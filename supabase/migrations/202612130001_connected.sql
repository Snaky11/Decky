-- Connected accounts use the existing auth.users UUID, including Workshop owners.
create schema if not exists decky_private;
revoke all on schema decky_private from public, anon, authenticated;

create table decky_private.profiles (
 id uuid primary key references auth.users on delete cascade,
 username text unique not null check(username ~ '^[a-z][a-z0-9_]{2,23}$'),
 renamed_at timestamptz not null default now(),
 suspended boolean not null default false,
 fields jsonb not null default '{}'::jsonb
);
create table decky_private.relationships (
 sender uuid references auth.users on delete cascade,
 recipient uuid references auth.users on delete cascade,
 accepted boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(sender,recipient), check(sender<>recipient)
);
create unique index connected_friend_pair on decky_private.relationships(least(sender,recipient), greatest(sender,recipient));
create index connected_inbox on decky_private.relationships(recipient);
create table decky_private.blocks (
 owner uuid references auth.users on delete cascade,
 target uuid references auth.users on delete cascade,
 primary key(owner,target), check(owner<>target)
);
create index connected_reverse_blocks on decky_private.blocks(target,owner);
create table decky_private.presence (
 owner uuid primary key references auth.users on delete cascade,
 status text not null check(status in ('online','away','dnd','invisible','offline','playing')),
 game text, expires timestamptz not null
);
create table decky_private.notices (
 id bigint generated always as identity primary key,
 owner uuid not null references auth.users on delete cascade,
 kind text not null, message text not null, created_at timestamptz not null default now(), read boolean not null default false
);
create index connected_notices on decky_private.notices(owner,id desc);
create table decky_private.reports (
 id bigint generated always as identity primary key,
 reporter uuid references auth.users on delete set null,
 target uuid references auth.users on delete set null,
 reason text not null, created_at timestamptz not null default now(), resolved boolean not null default false
);
create table decky_private.badges (
 owner uuid references auth.users on delete cascade,
 badge text not null check(badge in ('Decky Founder','Decky Developer','Decky Staff','Early Supporter','Beta Tester')),
 primary key(owner,badge)
);
create table decky_private.workshop_favorites (
 owner uuid references auth.users on delete cascade,
 entry uuid references public.workshop_entries on delete cascade,
 primary key(owner,entry)
);
create table decky_private.audit (
 id bigint generated always as identity primary key, operator text not null,
 target uuid, action text not null, created_at timestamptz not null default now()
);
create table decky_private.activity (
 id bigint generated always as identity primary key,
 owner uuid not null references auth.users on delete cascade,
 kind text not null check(kind in ('completed','milestone','achievement')),
 title text not null check(char_length(title) between 1 and 100),
 created_at timestamptz not null default now()
);
create index connected_activity_owner on decky_private.activity(owner,id desc);

do $$ declare tbl text; begin
 foreach tbl in array array['profiles','relationships','blocks','presence','notices','reports','badges','workshop_favorites','audit','activity'] loop
  execute format('alter table decky_private.%I enable row level security',tbl);
 end loop;
end $$;

create function decky_private.friends(a uuid,b uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from decky_private.relationships
 where (sender,recipient) in ((a,b),(b,a)) and accepted)
$$;
create function decky_private.blocked(a uuid,b uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from decky_private.blocks where (owner,target) in ((a,b),(b,a)))
$$;
create function decky_private.valid_name(name text) returns boolean language sql immutable set search_path='' as $$
 select coalesce(name ~ '^[a-z][a-z0-9_]{2,23}$' and name !~ '^(decky|official|admin|moderat|support|staff|founder|system)',false)
$$;
create function decky_private.valid_profile_image(data text, max_width integer, max_height integer) returns boolean
language plpgsql immutable set search_path='' as $$
declare bytes bytea; width integer; height integer; fourcc text;
begin
 if data='' then return true; end if;
 if char_length(data)>195000 or data !~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$' then return false; end if;
 bytes:=decode(substr(data,24),'base64');
 if length(bytes)<30 or substr(bytes,1,4)<>decode('52494646','hex')
   or substr(bytes,9,4)<>decode('57454250','hex') then return false; end if;
 fourcc:=encode(substr(bytes,13,4),'hex');
 case fourcc
  when '56503820' then
   if substr(bytes,24,3)<>decode('9d012a','hex') then return false; end if;
   width:=(get_byte(bytes,26)+256*get_byte(bytes,27)) & 16383;
   height:=(get_byte(bytes,28)+256*get_byte(bytes,29)) & 16383;
  when '56503858' then
   if (get_byte(bytes,20) & 2)<>0 then return false; end if;
   width:=1+get_byte(bytes,24)+256*get_byte(bytes,25)+65536*get_byte(bytes,26);
   height:=1+get_byte(bytes,27)+256*get_byte(bytes,28)+65536*get_byte(bytes,29);
  when '5650384c' then
   if get_byte(bytes,20)<>47 then return false; end if;
   width:=1+get_byte(bytes,21)+256*(get_byte(bytes,22) & 63);
   height:=1+(get_byte(bytes,22) >> 6)+4*get_byte(bytes,23)+1024*(get_byte(bytes,24) & 15);
  else return false;
 end case;
 return width between 1 and max_width and height between 1 and max_height;
exception when invalid_parameter_value or data_exception then return false;
end $$;
create function decky_private.visible_profile(viewer uuid, target uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('username',p.username,'displayName', p.fields->>'displayName','createdAt',u.created_at,
  'fields', p.fields - array['requestPolicy','sharePresence','shareGame','shareActivity','notifications','activityNotifications'],
  'game',case when viewer<>target and decky_private.friends(viewer,target) and p.fields->>'sharePresence'='true' and p.fields->>'shareGame'='true'
    then (select game from decky_private.presence where owner=target and status='playing' and expires>now()) end,
  'friendsCount',(select count(*) from decky_private.relationships where p.id in (sender,recipient) and accepted),
  'badges',coalesce((select jsonb_agg(badge order by badge) from (
    select badge from decky_private.badges where owner=p.id
    union select 'Workshop Creator' where exists(select 1 from public.workshop_entries where owner_id=p.id and status='approved')
    union select 'Theme Designer' where exists(select 1 from public.workshop_entries where owner_id=p.id and status='approved' and kind='theme')
  ) badges),'[]'::jsonb),
  'creations',coalesce((select jsonb_agg(jsonb_build_object('name',w.name,'id',w.id,'kind',w.kind)) from
     (select id,name,kind from public.workshop_entries where owner_id=p.id and status='approved' order by updated_at desc limit 30) w),'[]'::jsonb))
 from decky_private.profiles p join auth.users u on u.id=p.id where p.id=target and not p.suspended
 and (viewer=target or (not decky_private.blocked(viewer,target)
 and (p.fields->>'visibility'='public' or (p.fields->>'visibility'='friends' and decky_private.friends(viewer,target)))))
$$;

-- The only desktop entry point. Direct reads and writes are denied to app roles.
create function public.decky_connected(action text, input jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); existing decky_private.profiles%rowtype; target decky_private.profiles%rowtype;
 name text:=lower(btrim(coalesce(input->>'username',''))); item text; setting text; val jsonb; fields jsonb:='{}'; summary jsonb;
 state text; affected integer; unique_game text; active boolean; row_limit integer;
begin
 if me is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise sqlstate '42501'; end if;
 if jsonb_typeof(input)<>'object' or octet_length(input::text)>420000 then raise sqlstate '22023'; end if;
 select * into existing from decky_private.profiles where id=me;
 if existing.suspended and action not in ('export','delete') then raise sqlstate '42501'; end if;
 row_limit:=case when action='snapshot' then 24 when action in ('request','report','share') then 4 else 16 end;
 if not public.workshop_take_rate('decky:'||me::text||':'||case when action in
 ('snapshot','request','report','share') then action else 'other' end,row_limit) then raise sqlstate 'PT429'; end if;
 if action='availability' then
  return jsonb_build_object('available',decky_private.valid_name(name) and not exists(select 1 from decky_private.profiles where username=name and id<>me));
 elsif action='save' then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text,62));
  select * into existing from decky_private.profiles where id=me for update;
  if existing.suspended then raise sqlstate '42501'; end if;
  if not decky_private.valid_name(name) then raise sqlstate '22023'; end if;
  if existing.id is not null and existing.username<>name and existing.renamed_at>now()-interval '30 days' then
   raise sqlstate '22023' using message='Usernames can change once every 30 days.';
  end if;
  fields:=jsonb_build_object('visibility','private','requestPolicy','none')||coalesce(existing.fields,'{}');
  for item,val in select * from jsonb_each(coalesce(input->'fields','{}')) loop
   setting:=val#>>'{}';
   case
    when item='displayName' and jsonb_typeof(val)='string' and char_length(btrim(setting)) between 1 and 40 and setting !~ '[[:cntrl:]]'
      and lower(regexp_replace(setting,'[^[:alnum:]]','','g')) !~ '^(officialdecky|decky|staffdecky|admin)' then null;
    when item='bio' and jsonb_typeof(val)='string' and char_length(setting)<=280 then null;
    when item in ('favorites','platforms','stats','mostPlayed') and jsonb_typeof(val)='string' and char_length(setting)<=280 then null;
    when item='avatar' and jsonb_typeof(val)='string' and decky_private.valid_profile_image(setting,192,192) then null;
    when item='banner' and jsonb_typeof(val)='string' and decky_private.valid_profile_image(setting,720,220) then null;
    when item='visibility' and setting in ('private','friends','public') then null;
    when item='requestPolicy' and setting in ('none','exact') then null;
    when item in ('sharePresence','shareGame','shareActivity','notifications','activityNotifications') and jsonb_typeof(val)='boolean' then null;
    else raise sqlstate '22023';
   end case;
   fields:=fields||jsonb_build_object(item,val);
  end loop;
  if coalesce(fields->>'displayName','')='' then fields:=fields||jsonb_build_object('displayName',name); end if;
  insert into decky_private.profiles(id,username,fields) values(me,name,fields)
  on conflict(id) do update set username=excluded.username,fields=excluded.fields,
   renamed_at=case when decky_private.profiles.username=excluded.username then decky_private.profiles.renamed_at else now() end;
  if coalesce(fields->>'sharePresence','false')='false' then delete from decky_private.presence where owner=me; end if;
  if coalesce(fields->>'shareActivity','false')='false' then delete from decky_private.activity where owner=me; end if;
  return jsonb_build_object('saved',true);
 elsif action='export' then
  return jsonb_build_object('profile',to_jsonb(existing),'relationships',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from decky_private.relationships r where me in (sender,recipient)),
    'blocks',(select coalesce(jsonb_agg(b.target),'[]') from decky_private.blocks b where owner=me),
    'notifications',(select coalesce(jsonb_agg(to_jsonb(n)-'owner'),'[]') from decky_private.notices n where owner=me),
    'activity',(select coalesce(jsonb_agg(to_jsonb(a)-'owner'),'[]') from decky_private.activity a where owner=me),
    'workshop',(select coalesce(jsonb_agg(to_jsonb(w) - 'owner_id'),'[]') from public.workshop_entries w where owner_id=me),
    'workshopFavorites',(select coalesce(jsonb_agg(entry),'[]') from decky_private.workshop_favorites where owner=me),
    'badges',(select coalesce(jsonb_agg(badge),'[]') from decky_private.badges where owner=me),
    'account',(select jsonb_build_object('id',id,'email',email,'createdAt',created_at) from auth.users where id=me));
 elsif action='delete' then
  if input->>'confirm' is distinct from 'DELETE' or
    to_timestamp(coalesce((auth.jwt()->>'iat')::bigint,0))<now()-interval '5 minutes' or
    not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr')='array' then auth.jwt()->'amr' else '[]'::jsonb end) a
      where to_timestamp(coalesce((a->>'timestamp')::bigint,0))>=now()-interval '5 minutes') then raise sqlstate '42501'; end if;
  delete from auth.users where id=me;
  return jsonb_build_object('deleted',true);
 end if;

 if action='snapshot' then
  return jsonb_build_object('profile',case when existing.id is not null then to_jsonb(existing)-'suspended' end,'preview',decky_private.visible_profile(me,me),
   'relationships',coalesce((select jsonb_agg(to_jsonb(f)) from (
    select p.username, p.fields->>'displayName' as "displayName", r.accepted, r.sender=me as outgoing,
      case when r.accepted and s.expires>now() and s.status not in ('invisible','offline') and p.fields->>'sharePresence'='true' then s.status else 'offline' end as status,
      case when r.accepted and s.expires>now() and s.status='playing' and p.fields->>'sharePresence'='true' and p.fields->>'shareGame'='true' then s.game end as game
    from decky_private.relationships r join decky_private.profiles p on p.id=case when r.sender=me then r.recipient else r.sender end
    left join decky_private.presence s on s.owner=p.id
    where me in (r.sender,r.recipient) and not p.suspended and not decky_private.blocked(me,p.id) order by r.created_at desc limit 200
   ) f),'[]'),
   'blocked',coalesce((select jsonb_agg(p.username order by p.username) from decky_private.blocks b join decky_private.profiles p on p.id=b.target where b.owner=me),'[]'),
   'notices',coalesce((select jsonb_agg(to_jsonb(n)-'owner' order by n.id desc) from (select * from decky_private.notices where owner=me order by id desc limit 100) n),'[]'),
   'activity',coalesce((select jsonb_agg(to_jsonb(feed)) from (
    select p.username,a.kind,a.title,a.created_at from decky_private.relationships r
    join decky_private.profiles p on p.id=case when r.sender=me then r.recipient else r.sender end
    join lateral (
     select kind,title,created_at from decky_private.activity where owner=p.id
     union all
     select 'workshop',w.name,w.updated_at from public.workshop_entries w where w.owner_id=p.id and w.status='approved'
    ) a on true
    where me in (r.sender,r.recipient) and r.accepted and not p.suspended and not decky_private.blocked(me,p.id)
      and p.fields->>'shareActivity'='true' order by a.created_at desc limit 30
   ) feed),'[]'),
   'workshopFavorites',coalesce((select jsonb_agg(entry) from decky_private.workshop_favorites where owner=me),'[]'));
 end if;
 if existing.id is null then raise sqlstate '42501' using message='Create your Decky username first.'; end if;
 if action='presence' then
  state:=input->>'status';
  if state not in ('online','away','dnd','invisible','offline','playing') or state is null then raise sqlstate '22023'; end if;
  if state in ('invisible','offline') or existing.fields->>'sharePresence' is distinct from 'true' then
   delete from decky_private.presence where owner=me;
  else
   unique_game:=case when state='playing' and existing.fields->>'shareGame'='true' then left(input->>'game',100) end;
   insert into decky_private.presence values(me,state,unique_game,now()+interval '100 seconds')
   on conflict(owner) do update set status=excluded.status,game=excluded.game,expires=excluded.expires;
  end if;
  return '{}'::jsonb;
 elsif action='notice' then
  if input->>'operation'='readAll' then update decky_private.notices set read=true where owner=me and not read;
  elsif input->>'operation'='delete' then delete from decky_private.notices where owner=me and id=(input->>'id')::bigint;
  elsif input->>'operation'='read' then update decky_private.notices set read=true where owner=me and id=(input->>'id')::bigint;
  else raise sqlstate '22023'; end if;
  return '{}'::jsonb;
 elsif action='share' then
  if existing.fields->>'shareActivity' is distinct from 'true' then raise sqlstate '42501'; end if;
  insert into decky_private.activity(owner,kind,title) values(me,input->>'kind',btrim(input->>'title'));
  insert into decky_private.notices(owner,kind,message)
  select p.id,'activity','@'||existing.username||' shared '||left(btrim(input->>'title'),100)
  from decky_private.relationships r join decky_private.profiles p on p.id=case when r.sender=me then r.recipient else r.sender end
  where me in (r.sender,r.recipient) and r.accepted and not p.suspended and not decky_private.blocked(me,p.id)
    and p.fields->>'activityNotifications'='true' order by p.id;
  delete from decky_private.activity where owner=me and id not in (select id from decky_private.activity where owner=me order by id desc limit 40);
  return '{}'::jsonb;
 elsif action='workshopFavorite' then
  if input->>'favorite'='true' then
   insert into decky_private.workshop_favorites(owner,entry) select me,id from public.workshop_entries where status='approved' and id=(input->>'entry')::uuid on conflict do nothing;
  else delete from decky_private.workshop_favorites where owner=me and entry=(input->>'entry')::uuid;
  end if;
  return '{}'::jsonb;
 elsif action='workshopFavorites' then
  return jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(entry)) from (
    select w.id,w.name,w.description,w.creator,w.kind,w.version,w.min_version,w.updated_at,w.published_at,
      w.downloads,w.rating,w.rating_count,w.featured
    from decky_private.workshop_favorites f join public.workshop_entries w on w.id=f.entry
    where f.owner=me and w.status='approved' order by w.updated_at desc limit 60
  ) entry),'[]'));
 end if;
 select * into target from decky_private.profiles where username=name;
 if target.id is null or target.id=me then return '{}'::jsonb; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(least(me,target.id)::text||greatest(me,target.id)::text,61));
 if action='unblock' then
  delete from decky_private.blocks where owner=me and decky_private.blocks.target=target.id;
 elsif action='block' then
  insert into decky_private.blocks values(me,target.id) on conflict do nothing;
  delete from decky_private.relationships where (sender,recipient) in ((me,target.id),(target.id,me));
 elsif action='report' then
  if not decky_private.friends(me,target.id) and not exists(select 1 from decky_private.relationships where me in(sender,recipient) and target.id in(sender,recipient))
     and decky_private.visible_profile(me,target.id) is null then raise sqlstate '42501'; end if;
  if char_length(btrim(input->>'reason')) not between 8 and 400 or input->>'reason' is null then raise sqlstate '22023'; end if;
  if not exists (select 1 from decky_private.reports where reporter=me and decky_private.reports.target=target.id and not resolved) then
   insert into decky_private.reports(reporter,target,reason) values(me,target.id,btrim(input->>'reason'));
  end if;
 elsif target.suspended or decky_private.blocked(me,target.id) then
  return '{}'::jsonb;
 elsif action='view' then
  summary:=decky_private.visible_profile(me,target.id);
  active:=target.fields->>'requestPolicy'='exact' and not exists(select 1 from decky_private.relationships where me in (sender,recipient) and target.id in (sender,recipient));
  return jsonb_build_object('profile',summary,'requestable',coalesce(active,false));
 elsif action='request' then
  if target.fields->>'requestPolicy' is distinct from 'exact' then return '{}'::jsonb; end if;
  if (select count(*) from decky_private.relationships where me in (sender,recipient))>=180 then raise sqlstate '22023'; end if;
  if (select count(*) from decky_private.relationships where me in(sender,recipient) and created_at>now()-interval '1 day')>=24 then raise sqlstate 'PT429'; end if;
  if (select count(*) from decky_private.relationships where recipient=target.id and not accepted)>=25 then return '{}'::jsonb; end if;
  insert into decky_private.relationships(sender,recipient) values(me,target.id) on conflict do nothing;
  get diagnostics affected=row_count;
  if affected=1 and coalesce(target.fields->>'notifications','true')='true' then
   insert into decky_private.notices(owner,kind,message) values(target.id,'request','Friend request from @'||existing.username);
  end if;
 elsif action='accept' then
  update decky_private.relationships set accepted=true where sender=target.id and recipient=me and not accepted;
  get diagnostics affected=row_count;
  if affected=1 and coalesce(target.fields->>'notifications','true')='true' then
   insert into decky_private.notices(owner,kind,message) values(target.id,'accepted','Friend request accepted by @'||existing.username);
  end if;
 elsif action='decline' then
  delete from decky_private.relationships where sender=target.id and recipient=me and not accepted;
 elsif action='cancel' then
  delete from decky_private.relationships where sender=me and recipient=target.id and not accepted;
 elsif action='remove' then
  delete from decky_private.relationships where (sender,recipient) in ((me,target.id),(target.id,me)) and accepted;
 else raise sqlstate '22023';
 end if;
 return '{}'::jsonb;
end $$;

revoke all on function public.decky_connected(text,jsonb) from public, anon;
grant execute on function public.decky_connected(text,jsonb) to authenticated;

create function public.decky_moderate(target_id uuid, operation text, value text) returns void
language plpgsql security definer set search_path='' as $$
begin
 case operation
 when 'grant_badge' then insert into decky_private.badges(owner,badge) values(target_id,value) on conflict do nothing;
 when 'remove_badge' then delete from decky_private.badges where owner=target_id and badge=value;
 when 'suspend' then
   update decky_private.profiles set suspended=true where id=target_id;
   delete from decky_private.presence where owner=target_id;
 when 'restore' then update decky_private.profiles set suspended=false where id=target_id;
 when 'clear_profile' then update decky_private.profiles set fields=jsonb_build_object('visibility','private','requestPolicy','none') where id=target_id;
 when 'rename' then
   if not decky_private.valid_name(value) then raise sqlstate '22023'; end if;
   update decky_private.profiles set username=value,renamed_at=now() where id=target_id;
 when 'resolve_report' then update decky_private.reports set resolved=true where id=value::bigint and target=target_id;
 else raise sqlstate '22023';
 end case;
 insert into decky_private.audit(operator,target,action) values(coalesce(auth.uid()::text,session_user),target_id,operation);
end $$;
revoke all on function public.decky_moderate(uuid,text,text) from public,anon,authenticated;
grant execute on function public.decky_moderate(uuid,text,text) to service_role;

-- Workshop publishes moderation results to the same account's inbox.
create function decky_private.workshop_notice() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status is distinct from old.status and new.status in ('approved','rejected','removed') then
  insert into decky_private.notices(owner,kind,message)
  select owner_id,'workshop',left(name,120)||' · '||new.status from public.workshop_entries where id=new.entry_id;
 end if;
 return new;
end $$;
create trigger connected_workshop_review after update of status on public.workshop_versions
for each row execute function decky_private.workshop_notice();

-- PostgREST/Realtime sees only a recipient-owned change signal. Payloads stay in the private schema.
create table public.decky_inbox_revision (
 owner uuid primary key references auth.users on delete cascade,
 revision bigint not null default 1
);
alter table public.decky_inbox_revision enable row level security;
revoke all on public.decky_inbox_revision from public,anon,authenticated;
grant select on public.decky_inbox_revision to authenticated;
create policy own_connected_revision on public.decky_inbox_revision for select to authenticated using ((select auth.uid())=owner);
do $$ begin
 if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime') then
  alter publication supabase_realtime add table public.decky_inbox_revision;
 end if;
end $$;
create function decky_private.touch_inbox() returns trigger language plpgsql set search_path='' as $$
declare recipient_id uuid;
begin
 recipient_id:=coalesce(new.owner,old.owner);
 if exists(select 1 from auth.users where id=recipient_id) then
  insert into public.decky_inbox_revision(owner) values(recipient_id)
  on conflict(owner) do update set revision=public.decky_inbox_revision.revision+1;
 end if;
 return null;
end $$;
create trigger connected_inbox_touch after insert or update or delete on decky_private.notices
for each row execute function decky_private.touch_inbox();
-- Realtime signals deliberately contain only an owner and revision counter.
create function decky_private.signal(recipient_id uuid) returns void language sql set search_path='' as $$
 insert into public.decky_inbox_revision(owner)
 select id from auth.users where id=recipient_id
 on conflict(owner) do update set revision=public.decky_inbox_revision.revision+1
$$;

create function decky_private.relationship_signal() returns trigger language plpgsql set search_path='' as $$
declare first_id uuid:=coalesce(new.sender,old.sender); second_id uuid:=coalesce(new.recipient,old.recipient);
begin
 perform decky_private.signal(least(first_id,second_id));
 perform decky_private.signal(greatest(first_id,second_id));
 return null;
end $$;
create trigger connected_relationship_signal after insert or update or delete on decky_private.relationships
for each row execute function decky_private.relationship_signal();

create function decky_private.presence_signal() returns trigger language plpgsql set search_path='' as $$
declare actor uuid:=coalesce(new.owner,old.owner);
begin
 if tg_op='UPDATE' and (old.status,old.game) is not distinct from (new.status,new.game) and old.expires>now() then return null; end if;
 perform decky_private.signal(case when r.sender=actor then r.recipient else r.sender end)
 from decky_private.relationships r where actor in (r.sender,r.recipient) and r.accepted
 order by case when r.sender=actor then r.recipient else r.sender end;
 return null;
end $$;
create trigger connected_presence_signal after insert or update or delete on decky_private.presence
for each row execute function decky_private.presence_signal();

create function decky_private.account_security_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from decky_private.profiles where id=new.id)
    and (new.email is distinct from old.email or new.encrypted_password is distinct from old.encrypted_password) then
  insert into decky_private.notices(owner,kind,message)
  values(new.id,'security','Your Decky sign-in details changed.');
 end if;
 return new;
end $$;
create trigger connected_account_security_notice after update of email,encrypted_password on auth.users
for each row execute function decky_private.account_security_notice();

create function public.decky_workshop_identity(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('username',username,'suspended',suspended)
 from decky_private.profiles where id=p_owner),'{}'::jsonb)
$$;
revoke all on function public.decky_workshop_identity(uuid) from public,anon,authenticated;
grant execute on function public.decky_workshop_identity(uuid) to service_role;
revoke all on all functions in schema decky_private from public,anon,authenticated;
