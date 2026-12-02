import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { google } from "googleapis";
import { createAdminClient } from "@/lib/supabase/admin";
import { createGoogleOAuthClient } from "@/lib/integrations/google";
import { encryptOAuthCredentials, readOAuthCredentials } from "@/lib/integrations/oauth-credentials";
import { createContactActionUrl } from "@/lib/leads/contact-action";
import { safeErrorMetadata } from "@/lib/server/safe-error-metadata";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function encodeEmailHeader(value: string) {
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

async function getGmailConnection(
  supabase: ReturnType<typeof createAdminClient>,
  userId: string
) {
  // A Sheets connection does not carry Gmail scopes. Follow-ups must use
  // the dedicated Google Email connection.
  const { data, error } = await supabase
    .from("integration_connections")
    .select("credentials, provider_account_email")
    .eq("user_id", userId)
    .eq("provider", "google_email")
    .maybeSingle();

  if (error) {
    throw new Error("Google Email connection could not be loaded.");
  }

  if (
    !data?.credentials ||
    typeof data.credentials !== "object" ||
    !data.provider_account_email
  ) {
    return null;
  }

  return {
    provider: "google_email" as const,
    credentials: readOAuthCredentials(data.credentials),
    email: String(data.provider_account_email),
  };
}

async function sendFollowUpEmail(
  supabase: ReturnType<typeof createAdminClient>,
  input: {
    userId: string;
    to: string;
    subject: string;
    text: string;
    messageId: string;
    contactActionUrl: string;
  }
) {
  const connection =
    await getGmailConnection(
      supabase,
      input.userId
    );

  if (!connection) {
    throw new Error(
      "Connected Flowex Gmail account is unavailable."
    );
  }

  const oauth2Client =
    createGoogleOAuthClient();

  oauth2Client.setCredentials(
    connection.credentials
  );

  oauth2Client.on(
    "tokens",
    async (tokens) => {
      if (
        !tokens.access_token &&
        !tokens.refresh_token
      ) {
        return;
      }

      await supabase
        .from("integration_connections")
        .update({
          credentials: encryptOAuthCredentials({
            ...connection.credentials,
            ...tokens,
            refresh_token:
              tokens.refresh_token ||
              connection.credentials
                .refresh_token,
          }),
          updated_at:
            new Date().toISOString(),
        })
        .eq("user_id", input.userId)
        .eq(
          "provider",
          connection.provider
        );
    }
  );

  const gmail =
    google.gmail({
      version: "v1",
      auth: oauth2Client,
    });

  const htmlBody = `${escapeHtml(input.text).replace(/\r?\n/g, "<br>")}<p style="margin-top:24px"><a href="${escapeHtml(input.contactActionUrl)}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">Contacted</a></p>`;
  const rawMessage = [
    `From: ${connection.email}`,
    `To: ${input.to}`,
    `Reply-To: ${connection.email}`,
    `Message-ID: ${input.messageId}`,
    `Subject: ${encodeEmailHeader(input.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(
      htmlBody,
      "utf8"
    ).toString("base64"),
  ].join("\r\n");

  const response = await gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw: Buffer.from(
        rawMessage,
        "utf8"
      ).toString("base64url"),
    },
  });

  if (!response.data.id) {
    throw new Error("Gmail did not return a message ID.");
  }

  return response.data.id;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] || character);
}

function followUpMessageId(leadId: string) {
  return `<flowex-follow-up-${leadId}@flowex.app>`;
}

async function findFollowUpEmail(
  supabase: ReturnType<typeof createAdminClient>,
  userId: string,
  messageId: string
) {
  const connection = await getGmailConnection(supabase, userId);

  if (!connection) {
    throw new Error("Connected Flowex Gmail account is unavailable.");
  }

  const oauth2Client = createGoogleOAuthClient();
  oauth2Client.setCredentials(connection.credentials);

  const gmail = google.gmail({
    version: "v1",
    auth: oauth2Client,
  });

  const response = await gmail.users.messages.list({
    userId: "me",
    q: `rfc822msgid:${messageId.slice(1, -1)}`,
    maxResults: 1,
  });

  return response.data.messages?.[0]?.id || null;
}

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();

  if (!secret) {
    return process.env.NODE_ENV !== "production";
  }

  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }

  const expected = Buffer.from(secret, "utf8");
  const provided = Buffer.from(authorization.slice(7).trim(), "utf8");

  return (
    expected.byteLength >= 32 &&
    provided.byteLength === expected.byteLength &&
    timingSafeEqual(provided, expected)
  );
}

export async function GET(
  request: Request
) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  const supabase =
    createAdminClient();

  const now =
    new Date().toISOString();

  /*
    Privacy cleanup: Flowex keeps the lightweight lead record
    for no longer than seven days.
  */
  const { error: cleanupError } =
    await supabase
      .from("leads")
      .delete()
      .lte("expires_at", now);

  if (cleanupError) {
    console.error(
      "Flowex lead retention cleanup error:",
      safeErrorMetadata(cleanupError)
    );
  }

  const {
    data: dueLeads,
    error: dueError,
  } =
    await supabase
      .from("leads")
      .select(
        "id, user_id, lead_flow_id, email, status, contacted_at, follow_up_due_at, follow_up_sent_at, expires_at"
      )
      .eq("status", "new")
      .is("contacted_at", null)
      .is("follow_up_sent_at", null)
      .not("follow_up_due_at", "is", null)
      .lte("follow_up_due_at", now)
      .limit(100);

  if (dueError) {
    return NextResponse.json(
      {
        success: false,
        error: dueError.message,
      },
      { status: 500 }
    );
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const candidate of dueLeads || []) {
    /*
      Re-read immediately before sending. This is what prevents a
      follow-up if the business marked Contacted at the last moment.
    */
    const {
      data: lead,
      error: leadError,
    } =
      await supabase
        .from("leads")
        .select(
          "id, user_id, lead_flow_id, email, status, contacted_at, follow_up_due_at, follow_up_sent_at, expires_at, follow_up_claim_token"
        )
        .eq("id", candidate.id)
        .maybeSingle();

    if (
      leadError ||
      !lead ||
      lead.status !== "new" ||
      lead.contacted_at ||
      lead.follow_up_sent_at ||
      !lead.email
    ) {
      skipped += 1;
      continue;
    }

    const claimToken = crypto.randomUUID();

    const {
      data: claimed,
      error: claimError,
    } = await supabase.rpc("claim_due_follow_up", {
      p_lead_id: lead.id,
      p_claim_token: claimToken,
    });

    if (claimError) {
      failed += 1;
      console.error(
        "Flowex follow-up claim error:",
        safeErrorMetadata(claimError)
      );
      continue;
    }

    if (claimed !== true) {
      skipped += 1;
      continue;
    }

    const {
      data: settings,
    } =
      await supabase
        .from(
          "lead_follow_up_settings"
        )
        .select(
          "enabled, message"
        )
        .eq(
          "lead_flow_id",
          lead.lead_flow_id
        )
        .eq(
          "user_id",
          lead.user_id
        )
        .maybeSingle();

    if (
      !settings ||
      settings.enabled !== true ||
      !settings.message?.trim()
    ) {
      await supabase
        .from("leads")
        .update({
          follow_up_due_at: null,
          follow_up_claim_token: null,
          follow_up_claimed_at: null,
        })
        .eq("id", lead.id)
        .eq("follow_up_claim_token", claimToken);

      skipped += 1;
      continue;
    }

    const {
      data: flow,
    } =
      await supabase
        .from("lead_flows")
        .select("name")
        .eq(
          "id",
          lead.lead_flow_id
        )
        .eq(
          "user_id",
          lead.user_id
        )
        .maybeSingle();

    let gmailMessageId: string | null = null;

    try {
      const messageId = followUpMessageId(lead.id);
      gmailMessageId = await findFollowUpEmail(
        supabase,
        lead.user_id,
        messageId
      );

      if (!gmailMessageId) {
        const { data: currentLead, error: currentLeadError } = await supabase
          .from("leads")
          .select("id, user_id, email, status, contacted_at, follow_up_sent_at, expires_at, follow_up_claim_token")
          .eq("id", lead.id)
          .maybeSingle();

        if (
          currentLeadError ||
          !currentLead ||
          currentLead.status !== "new" ||
          currentLead.contacted_at ||
          currentLead.follow_up_sent_at ||
          currentLead.follow_up_claim_token !== claimToken ||
          !currentLead.email
        ) {
          skipped += 1;
          continue;
        }

        const contactActionUrl = await createContactActionUrl({
          supabase,
          leadId: currentLead.id,
          userId: currentLead.user_id,
          origin: new URL(request.url).origin,
          expiresAt: currentLead.expires_at || new Date(
            Date.now() + 7 * 24 * 60 * 60 * 1000
          ).toISOString(),
        });

        // Contacted can be clicked while the claim or token is being created.
        // Re-read after those steps, immediately before the external send.
        const { data: sendableLead, error: sendableLeadError } = await supabase
          .from("leads")
          .select("id, status, contacted_at, follow_up_sent_at, follow_up_claim_token")
          .eq("id", lead.id)
          .maybeSingle();

        if (
          sendableLeadError ||
          !sendableLead ||
          sendableLead.status !== "new" ||
          sendableLead.contacted_at ||
          sendableLead.follow_up_sent_at ||
          sendableLead.follow_up_claim_token !== claimToken
        ) {
          skipped += 1;
          continue;
        }

        gmailMessageId = await sendFollowUpEmail(
          supabase,
          {
            userId:
              lead.user_id,
            to:
              lead.email,
            subject:
              `Follow-up — ${
                flow?.name ||
                "Flowex"
              }`,
            text:
              settings.message.trim(),
            messageId,
            contactActionUrl,
          }
        );
      }

      if (!gmailMessageId) {
        throw new Error("Gmail did not return a message ID.");
      }

      const {
        data: finalizedLead,
        error: finalizeError,
      } = await supabase
        .from("leads")
        .update({
          follow_up_sent_at:
            new Date().toISOString(),
          follow_up_claim_token: null,
          follow_up_claimed_at: null,
          follow_up_gmail_message_id: gmailMessageId,
        })
        .eq("id", lead.id)
        .eq("follow_up_claim_token", claimToken)
        .eq("status", "new")
        .is(
          "contacted_at",
          null
        )
        .is(
          "follow_up_sent_at",
          null
        )
        .select("id")
        .maybeSingle();

      if (finalizeError || !finalizedLead) {
        throw new Error(
          finalizeError?.message ||
            "Flowex could not finalize the follow-up."
        );
      }

      sent += 1;
    } catch (error) {
      if (!gmailMessageId) {
        const messageId = followUpMessageId(lead.id);

        gmailMessageId = await findFollowUpEmail(
          supabase,
          lead.user_id,
          messageId
        ).catch(() => null);
      }

      if (!gmailMessageId) {
        const { error: releaseError } = await supabase
          .from("leads")
          .update({
            follow_up_claim_token: null,
            follow_up_claimed_at: null,
          })
          .eq("id", lead.id)
          .eq("follow_up_claim_token", claimToken);

        if (releaseError) {
          console.error(
            "Flowex follow-up claim release error:",
            safeErrorMetadata(releaseError)
          );
        }
      }

      failed += 1;
      console.error(
        "Flowex follow-up delivery error:",
        safeErrorMetadata(error)
      );
    }
  }

  return NextResponse.json({
    success: true,
    checked:
      dueLeads?.length || 0,
    sent,
    skipped,
    failed,
  });
}
