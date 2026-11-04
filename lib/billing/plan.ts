import { NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";

export async function requirePremiumAccess(userId: string) {
  const { data, error } = await createAdminClient()
    .from("subscriptions")
    .select("plan, lemon_squeezy_status, current_period_ends_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Flowex subscription access check error:", error.message);
    return NextResponse.json(
      { error: "Flowex could not verify access." },
      { status: 500 }
    );
  }

  const cancellationEnd = data?.current_period_ends_at
    ? new Date(data.current_period_ends_at).getTime()
    : NaN;
  const cancellationExpired =
    data?.lemon_squeezy_status === "cancelled" &&
    (!Number.isFinite(cancellationEnd) || cancellationEnd <= Date.now());

  if (
    (data?.plan !== "trial" && data?.plan !== "pro") ||
    data?.lemon_squeezy_status === "expired" ||
    cancellationExpired
  ) {
    return NextResponse.json(
      { error: "This feature requires Flowex Pro." },
      { status: 403 }
    );
  }

  return null;
}
