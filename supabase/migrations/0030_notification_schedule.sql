begin;

-- From here on people are told by what 0028 writes down: each minute the database looks
-- for something to tell, and calls the function that sends only when there is. The one
-- call a day of 0010 ends with it, so that nobody has two summaries on one morning.
--
-- The function has to know the mode "run" before this is applied. The way back is in
-- docs/NOTIFICATIONS.md: it takes the first of these two jobs away and puts the old one
-- back, with what 0010 already has in the vault.
--
-- Embedded Postgres has no scheduler.
do $setup$
begin
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'send-reminders';
    perform cron.schedule('notifications', '* * * * *', 'select private.notifications_tick()');
    perform cron.schedule('notifications-clean', '40 2 * * *', 'select private.notifications_clean()');
  end if;
end
$setup$;

commit;
