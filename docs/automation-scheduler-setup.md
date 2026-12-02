# Flowex background automation scheduler

Flowex has two protected workers:

- `GET /api/internal/lead-outbox/process` — drains destination writes, Gmail replies, and team notifications.
- `GET /api/follow-up/process` — sends due Gmail follow-ups and performs lead-retention cleanup.

Both require `Authorization: Bearer <CRON_SECRET>`. The production Vercel project already has a `CRON_SECRET` variable configured. Do not put its value in source control or in a chat message.

## Why a database scheduler is used

There is no scheduler declaration in the repository, and the production Supabase database currently has neither `pg_cron` nor `pg_net` installed. The Vercel project is reporting Hobby-tier log retention, so do not assume it supports the frequent schedule needed by one-hour follow-ups. Supabase `pg_cron` + `pg_net` can call the protected production routes without relying on a Vercel Cron frequency limit.

## One-time production setup

Run this in the Supabase SQL Editor for the Flowex production project. First copy the existing `CRON_SECRET` value from Vercel Project Settings → Environment Variables. Paste it only into the Vault command below; do not commit it.

```sql
-- Enable the available extensions.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Store the same secret used by the production Vercel project.
-- The production Vault currently has no secrets, so create this once.
select vault.create_secret(
  'PASTE_EXISTING_VERCEL_CRON_SECRET_HERE',
  'flowex_cron_secret',
  'Authorization secret for Flowex background worker requests'
);

-- If rotating this later, first retrieve the existing secret UUID by name:
select id from vault.secrets where name = 'flowex_cron_secret';

-- Then update that UUID (do not create a second secret with the same name):
-- select vault.update_secret(
--   'EXISTING_SECRET_UUID',
--   'NEW_MATCHING_VERCEL_CRON_SECRET',
--   'flowex_cron_secret',
--   'Authorization secret for Flowex background worker requests'
-- );

-- Avoid duplicate schedules when this setup is repeated.
select cron.unschedule(jobid)
from cron.job
where jobname in (
  'flowex-process-lead-outbox',
  'flowex-process-follow-ups'
);

-- Drain queued integrations and notifications every minute.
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

-- Check for due follow-ups every five minutes.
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
```

The secret must be the exact existing production `CRON_SECRET`, and it must be at least 32 characters because the route rejects shorter values.

## Verify

```sql
select jobid, jobname, schedule, active
from cron.job
where jobname in (
  'flowex-process-lead-outbox',
  'flowex-process-follow-ups'
)
order by jobname;

select jobid, status, start_time, end_time, return_message
from cron.job_run_details
where jobid in (
  select jobid from cron.job
  where jobname in (
    'flowex-process-lead-outbox',
    'flowex-process-follow-ups'
  )
)
order by start_time desc
limit 20;

select status_code, timed_out, error_msg, created
from net._http_response
order by created desc
limit 20;
```

Expected worker HTTP status is 200. A 401 means the Vault secret does not match the Vercel `CRON_SECRET` or the secret is too short. A 5xx response should be investigated in Vercel runtime logs.

## Operational notes

- The outbox worker claims at most five actions per invocation and retries retryable failures with backoff. It can take multiple minutes to drain a large backlog.
- Follow-ups are checked every five minutes; a configured one-hour delay therefore has up to roughly five minutes of scheduler delay.
- Do not call the replay endpoint automatically. Replaying blocked events can create duplicate external actions and requires explicit confirmation.
- Do not enable the schedule against preview deployments. It intentionally targets the production URL.
