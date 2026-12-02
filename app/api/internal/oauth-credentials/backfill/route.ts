import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { encryptOAuthCredentials } from "@/lib/integrations/oauth-credentials";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const authorization = request.headers.get("authorization");

  if (!secret || secret.length < 32 || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const expected = Buffer.from(secret, "utf8");
  const provided = Buffer.from(authorization.slice(7).trim(), "utf8");

  return provided.byteLength === expected.byteLength && timingSafeEqual(provided, expected);
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createAdminClient();
  const { data: connections, error } = await supabase
    .from("integration_connections")
    .select("id, user_id, provider, credentials, updated_at")
    .limit(500);

  if (error) {
    console.error("Flowex OAuth credential backfill lookup failed:", {
      code: error.code || "unknown",
    });
    return NextResponse.json(
      { success: false, error: "OAuth credentials could not be loaded." },
      { status: 500 }
    );
  }

  let encrypted = 0;
  let alreadyEncrypted = 0;
  let skipped = 0;
  let failed = 0;

  for (const connection of connections || []) {
    const credentials = connection.credentials;

    if (!credentials || typeof credentials !== "object" || Array.isArray(credentials)) {
      failed += 1;
      continue;
    }

    if ("flowex_oauth_credentials" in credentials) {
      alreadyEncrypted += 1;
      continue;
    }

    try {
      let update = supabase
        .from("integration_connections")
        .update({
          credentials: encryptOAuthCredentials(credentials as Record<string, unknown>),
          updated_at: new Date().toISOString(),
        })
        .eq("id", connection.id)
        .eq("user_id", connection.user_id)
        .eq("provider", connection.provider);

      update = connection.updated_at
        ? update.eq("updated_at", connection.updated_at)
        : update.is("updated_at", null);

      const { data, error: updateError } = await update.select("id");

      if (updateError) {
        failed += 1;
        console.error("Flowex OAuth credential backfill update failed:", {
          provider: connection.provider,
          code: updateError.code || "unknown",
        });
      } else if (!data?.length) {
        skipped += 1;
      } else {
        encrypted += 1;
      }
    } catch {
      failed += 1;
      console.error("Flowex OAuth credential backfill encryption failed:", {
        provider: connection.provider,
      });
    }
  }

  return NextResponse.json({
    success: failed === 0,
    scanned: connections?.length || 0,
    encrypted,
    alreadyEncrypted,
    skipped,
    failed,
  });
}
