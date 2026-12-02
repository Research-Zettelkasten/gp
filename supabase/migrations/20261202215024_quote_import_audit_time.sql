-- Some installations also require the legacy text timestamp on audit records.
-- Provide server time when an authenticated operation omits it.
do $$
begin
 if exists(select 1 from information_schema.columns where table_schema='public'
  and table_name='audit_logs' and column_name='timestamp' and data_type='text' and column_default is null) then
  alter table public.audit_logs alter column "timestamp" set default
    to_char(current_timestamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 end if;
end $$;
