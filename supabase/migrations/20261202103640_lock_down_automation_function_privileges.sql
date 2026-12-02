-- Tighten access to SECURITY DEFINER automation helpers.
-- The application calls these RPCs with the Supabase service role; trigger
-- functions are invoked by their triggers and do not need client EXECUTE grants.

begin;

revoke all on function public.check_intake_rate_limit(uuid, text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.check_intake_rate_limit(uuid, text, timestamptz, integer)
  to service_role;

revoke all on function public.claim_due_follow_up(uuid, text)
  from public, anon, authenticated;
grant execute on function public.claim_due_follow_up(uuid, text)
  to service_role;

revoke all on function public.cleanup_intake_rate_limits()
  from public, anon, authenticated;
grant execute on function public.cleanup_intake_rate_limits()
  to service_role;

revoke all on function public.enforce_notification_email_limit()
  from public, anon, authenticated;

revoke all on function public.handle_new_user()
  from public, anon, authenticated;

-- Remove duplicate permissive policies with identical predicates. The
-- remaining policies preserve the same owner checks and the restrictive
-- parent-ownership and premium-access policies continue to apply.
drop policy if exists "Users can delete own leads" on public.leads;
drop policy if exists "Users can update own leads" on public.leads;
drop policy if exists "Users can view own leads" on public.leads;

commit;
