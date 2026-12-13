-- Read-only audit. A passing deployment returns true for every row.
with checks(check_name, passes) as (
    select 'Connected and Workshop tables enforce row-level security',
        (select count(*) = 17 and bool_and(c.relrowsecurity)
           from pg_class c join pg_namespace n on n.oid=c.relnamespace
          where c.relkind='r' and (
              (n.nspname='decky_private' and c.relname in (
                  'profiles','relationships','blocks','presence','notices','reports',
                  'badges','workshop_favorites','audit','activity'
              ))
              or (n.nspname='public' and c.relname in (
                  'decky_inbox_revision','workshop_entries','workshop_versions','workshop_reports',
                  'workshop_ratings','workshop_rate','workshop_announcements'
              ))
          ))
    union all select 'Account clients cannot read private schema objects directly',
        not has_schema_privilege('anon','decky_private','USAGE')
        and not has_schema_privilege('authenticated','decky_private','USAGE')
    union all select 'Only signed-in app users receive account RPC permission',
        not has_function_privilege('anon','public.decky_connected(text,jsonb)','EXECUTE')
        and has_function_privilege('authenticated','public.decky_connected(text,jsonb)','EXECUTE')
    union all select 'Moderation and Workshop creator identity remain server only',
        not has_function_privilege('anon','public.decky_moderate(uuid,text,text)','EXECUTE')
        and not has_function_privilege('authenticated','public.decky_moderate(uuid,text,text)','EXECUTE')
        and has_function_privilege('service_role','public.decky_moderate(uuid,text,text)','EXECUTE')
        and not has_function_privilege('anon','public.decky_workshop_identity(uuid)','EXECUTE')
        and not has_function_privilege('authenticated','public.decky_workshop_identity(uuid)','EXECUTE')
        and has_function_privilege('service_role','public.decky_workshop_identity(uuid)','EXECUTE')
    union all select 'Anonymous and signed-in app users cannot access Workshop tables directly',
        not exists (
            select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relname in (
                'workshop_entries','workshop_versions','workshop_reports',
                'workshop_ratings','workshop_rate','workshop_announcements'
            ) and (
                has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE')
                or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')
            )
        )
    union all select 'Realtime inbox is read-only for signed-in users and isolates recipients',
        has_table_privilege('authenticated','public.decky_inbox_revision','SELECT')
        and not has_table_privilege('authenticated','public.decky_inbox_revision','INSERT,UPDATE,DELETE')
        and not has_table_privilege('anon','public.decky_inbox_revision','SELECT,INSERT,UPDATE,DELETE')
        and exists (
            select 1 from pg_policies where schemaname='public' and tablename='decky_inbox_revision'
            and policyname='own_connected_revision' and cmd='SELECT'
            and roles=array['authenticated']::name[] and qual like '%auth.uid()%'
        )
        and exists (
            select 1 from pg_publication_tables where pubname='supabase_realtime'
            and schemaname='public' and tablename='decky_inbox_revision'
        )
    union all select 'Workshop package bucket is private and guarded by a restrictive policy',
        exists (select 1 from storage.buckets where id='decky-workshop' and not public)
        and exists (
            select 1 from pg_policies where schemaname='storage' and tablename='objects'
            and policyname='decky_workshop_private_objects' and permissive='RESTRICTIVE'
        )
)
select check_name, coalesce(passes,false) as passes from checks order by check_name;
