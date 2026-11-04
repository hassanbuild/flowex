-- Preserve a cancelled subscription's existing trial/Pro entitlement until
-- Lemon Squeezy's ends_at deadline, and enforce that deadline if the expiry
-- webhook is delayed or missed.

create or replace function public.apply_lemon_squeezy_subscription_webhook(
  p_delivery_hash text,
  p_event_name text,
  p_user_id uuid,
  p_customer_id text,
  p_subscription_id text,
  p_variant_id text,
  p_status text,
  p_billing_interval text,
  p_trial_ends_at timestamptz,
  p_current_period_ends_at timestamptz,
  p_cancel_at_period_end boolean,
  p_plan text,
  p_provider_updated_at timestamptz,
  p_subscription_started_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  stored_updated_at timestamptz;
begin
  insert into public.lemon_squeezy_webhook_deliveries (
    delivery_hash,
    event_name,
    subscription_id,
    provider_updated_at
  )
  values (
    p_delivery_hash,
    p_event_name,
    p_subscription_id,
    p_provider_updated_at
  )
  on conflict (delivery_hash) do nothing;

  if not found then
    return 'duplicate';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user_id::text));

  select lemon_squeezy_updated_at
  into stored_updated_at
  from public.subscriptions
  where user_id = p_user_id
  limit 1;

  if found and (
    stored_updated_at is not null
    and p_provider_updated_at <= stored_updated_at
  ) then
    return 'stale';
  end if;

  if found then
    update public.subscriptions as subscription
    set
      plan = case
        when p_status = 'cancelled'
          and p_current_period_ends_at > statement_timestamp()
          then subscription.plan
        else p_plan
      end,
      lemon_squeezy_customer_id = p_customer_id,
      lemon_squeezy_subscription_id = p_subscription_id,
      lemon_squeezy_variant_id = p_variant_id,
      lemon_squeezy_status = p_status,
      billing_interval = p_billing_interval,
      trial_ends_at = p_trial_ends_at,
      current_period_ends_at = p_current_period_ends_at,
      cancel_at_period_end = p_cancel_at_period_end,
      lemon_squeezy_updated_at = p_provider_updated_at,
      subscription_started_at = coalesce(
        subscription.subscription_started_at,
        p_subscription_started_at
      ),
      updated_at = now()
    where subscription.user_id = p_user_id;
  else
    insert into public.subscriptions (
      user_id,
      plan,
      lemon_squeezy_customer_id,
      lemon_squeezy_subscription_id,
      lemon_squeezy_variant_id,
      lemon_squeezy_status,
      billing_interval,
      trial_ends_at,
      current_period_ends_at,
      cancel_at_period_end,
      lemon_squeezy_updated_at,
      subscription_started_at,
      updated_at
    )
    values (
      p_user_id,
      p_plan,
      p_customer_id,
      p_subscription_id,
      p_variant_id,
      p_status,
      p_billing_interval,
      p_trial_ends_at,
      p_current_period_ends_at,
      p_cancel_at_period_end,
      p_provider_updated_at,
      p_subscription_started_at,
      now()
    );
  end if;

  return 'applied';
end;
$$;

revoke all on function public.apply_lemon_squeezy_subscription_webhook(
  text, text, uuid, text, text, text, text, text, timestamptz,
  timestamptz, boolean, text, timestamptz, timestamptz
) from public, anon, authenticated;
grant execute on function public.apply_lemon_squeezy_subscription_webhook(
  text, text, uuid, text, text, text, text, text, timestamptz,
  timestamptz, boolean, text, timestamptz, timestamptz
) to service_role;

create or replace function public.has_premium_access()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.subscriptions
    where user_id = (select auth.uid())
      and plan in ('trial', 'pro')
      and lemon_squeezy_status is distinct from 'expired'
      and (
        lemon_squeezy_status is distinct from 'cancelled'
        or current_period_ends_at > statement_timestamp()
      )
  );
$$;

revoke all on function public.has_premium_access() from public, anon;
grant execute on function public.has_premium_access() to authenticated;

create or replace function public.enforce_account_monthly_lead_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_plan text;
  v_subscription_status text;
  v_subscription_ends_at timestamptz;
  v_subscription_started_at timestamptz;
  v_period_start timestamptz;
  v_period_end timestamptz;
begin
  select
    subscription.plan,
    subscription.lemon_squeezy_status,
    subscription.current_period_ends_at,
    subscription.subscription_started_at
  into
    v_plan,
    v_subscription_status,
    v_subscription_ends_at,
    v_subscription_started_at
  from public.subscriptions subscription
  where subscription.user_id = new.user_id
  limit 1
  for share;

  if not found
    or v_plan is null
    or v_plan not in ('trial', 'pro')
    or v_subscription_status = 'expired'
    or (
      v_subscription_status = 'cancelled'
      and (
        v_subscription_ends_at is null
        or v_subscription_ends_at <= statement_timestamp()
      )
    )
  then
    raise exception using
      errcode = 'P1003',
      message = 'lead_capture_access_unavailable';
  end if;

  if v_subscription_started_at is null then
    raise exception using
      errcode = 'P1002',
      message = 'subscription_start_missing';
  end if;

  select usage_period.period_start, usage_period.period_end
  into v_period_start, v_period_end
  from public.subscription_usage_period(
    v_subscription_started_at,
    statement_timestamp()
  ) usage_period;

  insert into public.account_lead_usage (
    user_id,
    usage_period_start,
    usage_period_end,
    leads_used
  ) values (
    new.user_id,
    v_period_start,
    v_period_end,
    1
  )
  on conflict (user_id, usage_period_start) do update
    set leads_used = public.account_lead_usage.leads_used + 1,
        updated_at = statement_timestamp()
    where public.account_lead_usage.leads_used < 3000;

  if not found then
    raise exception using
      errcode = 'P1001',
      message = 'account_monthly_lead_limit_reached';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_account_monthly_lead_limit()
  from public, anon, authenticated;
grant execute on function public.enforce_account_monthly_lead_limit()
  to service_role;

notify pgrst, 'reload schema';
