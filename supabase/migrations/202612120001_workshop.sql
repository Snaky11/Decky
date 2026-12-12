create table public.workshop_entries (
    id uuid primary key,
    owner_id uuid not null references auth.users(id) on delete cascade,
    local_id text not null,
    name text not null check (length(name) between 1 and 120),
    description text not null check (length(description) <= 4000),
    creator text not null check (length(creator) between 1 and 60),
    kind text not null check (kind in ('theme','big-picture-theme','wallpaper','cover','background','layout','widgets','icons','collection')),
    version text not null,
    min_version text not null,
    max_version text,
    status text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
    current_version_id uuid,
    featured boolean not null default false,
    downloads bigint not null default 0,
    trend_count bigint not null default 0,
    trend_week date,
    rating numeric(4,3),
    rating_count bigint not null default 0,
    published_at timestamptz,
    updated_at timestamptz not null default now(),
    unique (owner_id, local_id)
);
create table public.workshop_versions (
    id uuid primary key,
    entry_id uuid not null references public.workshop_entries(id) on delete cascade,
    version text not null,
    metadata jsonb not null,
    object_key text not null unique,
    status text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
    created_at timestamptz not null default now(),
    unique(entry_id,version)
);
alter table public.workshop_entries add foreign key(current_version_id) references public.workshop_versions(id) on delete set null;
create table public.workshop_ratings (
    entry_id uuid not null references public.workshop_entries(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    rating smallint not null check (rating between 1 and 5),
    primary key(entry_id,user_id)
);
create table public.workshop_reports (
    id bigint generated always as identity primary key,
    entry_id uuid not null references public.workshop_entries(id) on delete cascade,
    reporter uuid not null references auth.users(id) on delete cascade,
    reason text not null check (reason in ('inappropriate','copyright','malicious','other')),
    status text not null default 'pending' check (status in ('pending','resolved','dismissed')),
    created_at timestamptz not null default now(),
    unique(entry_id,reporter,reason)
);
create table public.workshop_rate (
    bucket text not null,
    slot bigint not null,
    requests integer not null default 1,
    primary key(bucket,slot)
);
create table public.workshop_announcements (
    id bigint generated always as identity primary key,
    entry_id uuid not null references public.workshop_entries(id) on delete cascade,
    version_id uuid not null references public.workshop_versions(id) on delete cascade,
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    unique(version_id)
);
create index workshop_public_idx on public.workshop_entries(status, updated_at desc);
create index workshop_version_idx on public.workshop_versions(entry_id,status,created_at desc);
create index workshop_reports_pending on public.workshop_reports(status,created_at);
alter table public.workshop_entries enable row level security;
alter table public.workshop_versions enable row level security;
alter table public.workshop_ratings enable row level security;
alter table public.workshop_reports enable row level security;
alter table public.workshop_rate enable row level security;
alter table public.workshop_announcements enable row level security;
-- The Edge function is the public API. Direct REST access is denied to client roles.
revoke all on public.workshop_entries,public.workshop_versions,public.workshop_ratings,public.workshop_reports,public.workshop_rate,public.workshop_announcements from anon,authenticated;
grant all on public.workshop_entries,public.workshop_versions,public.workshop_ratings,public.workshop_reports,public.workshop_rate,public.workshop_announcements to service_role;
grant usage,select on sequence public.workshop_reports_id_seq,public.workshop_announcements_id_seq to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('decky-workshop','decky-workshop',false,8388608,array['application/json'])
on conflict(id) do nothing;
-- Private bucket. The dedicated function uses server credentials; these restrictive
-- policies also prevent permissive policies from another app exposing this bucket.
create policy decky_workshop_private_objects on storage.objects as restrictive
for all to anon,authenticated
using (bucket_id<>'decky-workshop') with check (bucket_id<>'decky-workshop');

create function public.workshop_take_rate(p_bucket text,p_limit integer) returns boolean
language plpgsql set search_path = '' as $$
declare bucket_slot bigint:=floor(extract(epoch from now())/60); used integer;
begin
    insert into public.workshop_rate(bucket,slot) values (p_bucket,bucket_slot)
    on conflict(bucket,slot) do update set requests=public.workshop_rate.requests+1
    returning requests into used;
    if random()<0.01 then delete from public.workshop_rate where slot<bucket_slot-120; end if;
    return used<=p_limit;
end
$$;

create function public.workshop_submit(p_id uuid,p_entry uuid,p_owner uuid,p_local text,p_metadata jsonb,p_object text)
returns uuid language plpgsql set search_path='' as $$
declare active public.workshop_entries%rowtype;
begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text||':'||p_local,0));
    if p_entry is null then
        insert into public.workshop_entries(id,owner_id,local_id,name,description,creator,kind,version,min_version,max_version)
        values (p_id,p_owner,p_local,p_metadata->>'name',p_metadata->>'description',p_metadata->>'creator',p_metadata->>'kind',p_metadata->>'version',p_metadata->>'min_version',p_metadata->>'max_version')
        returning * into active;
    else
        select * into active from public.workshop_entries where id=p_entry and owner_id=p_owner and local_id=p_local for update;
        if not found or active.status='removed' then raise sqlstate '42501'; end if;
        if active.kind<>p_metadata->>'kind' then raise sqlstate '22023'; end if;
    end if;
    insert into public.workshop_versions(id,entry_id,version,metadata,object_key)
    values(p_id,active.id,p_metadata->>'version',p_metadata,p_object);
    return active.id;
end
$$;

create function public.workshop_review(p_version uuid,p_decision text,p_featured boolean default false)
returns void language plpgsql set search_path='' as $$
declare candidate public.workshop_versions%rowtype; active public.workshop_entries%rowtype;
begin
    select * into candidate from public.workshop_versions where id=p_version for update;
    if not found then raise sqlstate '22023'; end if;
    select * into active from public.workshop_entries where id=candidate.entry_id for update;
    if p_decision='removed' then
        update public.workshop_entries set status='removed',featured=false,updated_at=now() where id=active.id;
        update public.workshop_versions set status='removed' where entry_id=active.id and status in ('pending','approved');
        return;
    end if;
    if candidate.status<>'pending' or active.status='removed' or p_decision not in ('approved','rejected')
      then raise sqlstate '22023'; end if;
    if p_decision='approved' and active.current_version_id is not null
       and exists(select 1 from public.workshop_versions where id=active.current_version_id and created_at>=candidate.created_at)
      then raise sqlstate '22023'; end if;
    update public.workshop_versions set status=p_decision where id=p_version;
    if p_decision='approved' then
        update public.workshop_entries set status='approved',featured=p_featured,current_version_id=p_version,
            name=candidate.metadata->>'name',description=candidate.metadata->>'description',creator=candidate.metadata->>'creator',
            version=candidate.version,min_version=candidate.metadata->>'min_version',max_version=candidate.metadata->>'max_version',
            published_at=coalesce(published_at,now()),updated_at=now() where id=active.id;
        insert into public.workshop_announcements(entry_id,version_id) values(active.id,p_version) on conflict do nothing;
    elsif active.current_version_id is null then
        update public.workshop_entries set status='rejected',updated_at=now() where id=active.id;
    end if;
end
$$;

create function public.workshop_downloaded(p_id uuid) returns void
language sql set search_path='' as $$
    update public.workshop_entries set downloads=downloads+1,
        trend_count=case when trend_week=date_trunc('week',now())::date then trend_count+1 else 1 end,
        trend_week=date_trunc('week',now())::date where id=p_id and status='approved';
$$;

create function public.workshop_rate_item(p_id uuid,p_user uuid,p_rating smallint) returns void
language plpgsql set search_path='' as $$
begin
    perform 1 from public.workshop_entries where id=p_id and status='approved' and owner_id<>p_user for update;
    if not found then raise sqlstate '42501'; end if;
    insert into public.workshop_ratings(entry_id,user_id,rating) values(p_id,p_user,p_rating)
    on conflict(entry_id,user_id) do update set rating=excluded.rating;
    update public.workshop_entries e set (rating,rating_count)=(select avg(rating),count(*) from public.workshop_ratings where entry_id=e.id) where e.id=p_id;
end
$$;

revoke execute on function public.workshop_take_rate(text,integer),public.workshop_submit(uuid,uuid,uuid,text,jsonb,text),
    public.workshop_review(uuid,text,boolean),public.workshop_downloaded(uuid),public.workshop_rate_item(uuid,uuid,smallint) from public,anon,authenticated;
grant execute on function public.workshop_take_rate(text,integer),public.workshop_submit(uuid,uuid,uuid,text,jsonb,text),
    public.workshop_review(uuid,text,boolean),public.workshop_downloaded(uuid),public.workshop_rate_item(uuid,uuid,smallint) to service_role;
