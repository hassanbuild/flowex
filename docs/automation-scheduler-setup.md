# Flowex background automation scheduler

Flowex uses two protected production workers:

- `GET /api/internal/lead-outbox/process` — drains connected destination writes, Gmail replies, and team notifications.
- `GET /api/follow-up/process` — sends due Gmail follow-ups and performs lead-retention cleanup.

Both require `Authorization: Bearer <CRON_SECRET>`. The secret is configured as a sensitive Production environment variable in Vercel and stored separately in Supabase Vault as `flowex_cron_secret`. Never put its value in source control or chat.

## Production status

The production Flowex Supabase project has `pg_cron`, `pg_net`, and Supabase Vault installed. The two schedules are active:

- `flowex-process-lead-outbox`: every minute.
- `flowex-process-follow-ups`: every five minutes.

The scheduler calls the production Vercel hostname `https://flowex-snowy.vercel.app`.

## Provisioning a new environment

1. Add a cryptographically random `CRON_SECRET` of at least 32 characters to the Vercel environment as a sensitive variable.
2. Store the exact same value in Supabase Vault under the name `flowex_cron_secret`. Do not commit the value.
3. Apply the scheduler migration after Vault is provisioned. It enables the required extensions, removes any existing jobs with the same names, and creates the two schedules.
4. Ensure the Vercel deployment has picked up the environment variable before expecting successful worker requests.

Example Vault setup (replace the placeholder in the SQL editor only; never commit the real value):

```sql
select vault.create_secret(
  'REPLACE_WITH_THE_MATCHING_CRON_SECRET',
  'flowex_cron_secret',
  'Authorization secret for Flowex background worker requests'
);
```

## Verification

Check the configured jobs:

```sql
select jobid, jobname, schedule, active
from cron.job
where jobname in (
  'flowex-process-lead-outbox',
  'flowex-process-follow-ups'
)
order by jobname;
```

Inspect recent scheduler runs:

```sql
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
```

Inspect recent HTTP responses:

```sql
select status_code, timed_out, error_msg, created
from net._http_response
order by created desc
limit 20;
```

Expected worker HTTP status is 200. A 401 means the Vault secret does not match the deployed Vercel `CRON_SECRET` or the secret is too short. A 5xx response should be investigated in Vercel runtime logs.

## Operational notes

- The outbox worker claims at most five actions per invocation and retries retryable failures with backoff. It can take multiple minutes to drain a large backlog.
- Follow-ups are checked every five minutes; a configured one-hour delay therefore has up to roughly five minutes of scheduler delay.
- Do not call the replay endpoint automatically. Replaying blocked events can create duplicate external actions and requires explicit confirmation.
- Do not enable the schedule against preview deployments. It intentionally targets the production URL.
