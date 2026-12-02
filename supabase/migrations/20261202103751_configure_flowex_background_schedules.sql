-- Configure production background processing through Supabase pg_cron + pg_net.
-- Provision the matching flowex_cron_secret in Vault before enabling these jobs.
-- The secret value must match the production Vercel CRON_SECRET and must never be committed.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid)
from cron.job
where jobname in ('flowex-process-lead-outbox', 'flowex-process-follow-ups');

select cron.schedule(
  'flowex-process-lead-outbox',
  '* * * * *',
  $job$
    select net.http_get(
      url := 'https://flowex-snowy.vercel.app/api/internal/lead-outbox/process',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'flowex_cron_secret'
          limit 1
        )
      ),
      timeout_milliseconds := 10000
    );
  $job$
);

select cron.schedule(
  'flowex-process-follow-ups',
  '*/5 * * * *',
  $job$
    select net.http_get(
      url := 'https://flowex-snowy.vercel.app/api/follow-up/process',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'flowex_cron_secret'
          limit 1
        )
      ),
      timeout_milliseconds := 10000
    );
  $job$
);
