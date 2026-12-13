create table decky_private.messages (
    id bigint generated always as identity primary key,
    sender uuid not null references decky_private.profiles(id) on delete cascade,
    recipient uuid not null references decky_private.profiles(id) on delete cascade,
    member_low uuid generated always as (least(sender,recipient)) stored,
    member_high uuid generated always as (greatest(sender,recipient)) stored,
    client_id uuid not null,
    body text not null check (char_length(body) between 1 and 2000),
    created_at timestamptz not null default now(),
    check (sender <> recipient),
    unique (sender,client_id)
);
create index connected_message_thread on decky_private.messages(member_low,member_high,id);
create index connected_message_recipient on decky_private.messages(recipient);
alter table decky_private.messages enable row level security;
revoke all on decky_private.messages from public,anon,authenticated;

create function public.decky_messages(action text, input jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
    actor uuid := auth.uid();
    peer uuid;
    low uuid;
    high uuid;
    cursor_before bigint;
    cursor_after bigint;
    request_id uuid;
    content text;
    sent decky_private.messages%rowtype;
    result jsonb;
begin
    if actor is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then
        raise sqlstate '42501';
    end if;
    if jsonb_typeof(input) is distinct from 'object' or octet_length(input::text)>20000
       or action is null or action not in ('thread','send') then
        raise sqlstate '22023';
    end if;
    if input ? 'peer' then
        peer := (input->>'peer')::uuid;
    elsif action='thread' then
        select id into peer from decky_private.profiles where username=lower(btrim(input->>'username'));
    end if;
    if peer is null or peer=actor then raise sqlstate '42501'; end if;
    low:=least(actor,peer);
    high:=greatest(actor,peer);

    -- Use the same pair lock as friend removal and blocking.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(low::text||high::text,61));
    if not decky_private.friends(actor,peer) or decky_private.blocked(actor,peer)
       or (select count(*) from decky_private.profiles where id in (actor,peer) and not suspended)<>2 then
        raise sqlstate '42501';
    end if;
    if not public.workshop_take_rate('decky:messages:'||actor::text||':'||action,case when action='send' then 30 else 90 end) then
        raise sqlstate 'PT429';
    end if;

    if action='send' then
        request_id:=(input->>'clientId')::uuid;
        content:=btrim(replace(input->>'body',E'\r\n',E'\n'),E' \r\n\t');
        if request_id is null or content is null or char_length(content) not between 1 and 2000
            or regexp_replace(content,E'[\n\t]','','g') ~ '[[:cntrl:]]' then
            raise sqlstate '22023';
        end if;
        insert into decky_private.messages(sender,recipient,client_id,body)
        values(actor,peer,request_id,content)
        on conflict(sender,client_id) do nothing returning * into sent;
        if not found then
            select * into sent from decky_private.messages where sender=actor and client_id=request_id;
            if sent.recipient<>peer or sent.body<>content then raise sqlstate '22023'; end if;
        else
            -- Realtime publishes recipient-scoped revision counters, never message data.
            perform decky_private.signal(low);
            perform decky_private.signal(high);
        end if;
        return jsonb_build_object('id',sent.id::text,'body',sent.body,'sentAt',sent.created_at,'mine',true);
    end if;

    cursor_before:=(input->>'before')::bigint;
    cursor_after:=(input->>'after')::bigint;
    if (cursor_before is not null and cursor_after is not null) or cursor_before<=0 or cursor_after<=0 then
        raise sqlstate '22023';
    end if;

    if cursor_after is null then
        with page as (
            select id,sender,body,created_at from decky_private.messages
            where member_low=low and member_high=high and (cursor_before is null or id<cursor_before)
            order by id desc limit 51
        ), visible as (select * from page order by id desc limit 50)
        select jsonb_build_object(
            'messages',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'body',body,'sentAt',created_at,'mine',sender=actor) order by id),'[]'),
            'before',case when (select count(*) from page)>50 then min(id)::text end
        ) into result from visible;
    else
        with page as (
            select id,sender,body,created_at from decky_private.messages
            where member_low=low and member_high=high and id>cursor_after order by id limit 50
        )
        select jsonb_build_object(
            'messages',coalesce(jsonb_agg(jsonb_build_object('id',id::text,'body',body,'sentAt',created_at,'mine',sender=actor) order by id),'[]')
        ) into result from page;
    end if;
    return result||jsonb_build_object('peer',peer);
end $$;

revoke all on function public.decky_messages(text,jsonb) from public,anon,authenticated;
grant execute on function public.decky_messages(text,jsonb) to authenticated;
