// Drains private.notification_outbox and sends each row as a Resend template.
//
// Kinds: interest_offer, interest_request, offer_received, offer_decided, and
// new_message (a chat message left unread, queued by pg_cron).
//
// Called by pg_net right after a transaction queues an email, and by a pg_cron
// sweep every 5 minutes. The request body is ignored: recipients and content
// come only from the outbox, so a forged call can at most send what is already
// queued. Callers must still present EMAIL_WORKER_SECRET.
//
// Secrets (Edge Functions > Secrets):
//   RESEND_API_KEY       sending-only key restricted to mail.desajarak.my.id
//   EMAIL_WORKER_SECRET  same value as the Vault secret email_worker_secret
//   SITE_URL             optional, default https://desajarak.my.id
//   EMAIL_FROM           optional, default "Desa Jarak <notifikasi@mail.desajarak.my.id>"

import { createClient } from "npm:@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const WORKER_SECRET = Deno.env.get("EMAIL_WORKER_SECRET") ?? "";
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://desajarak.my.id").replace(/\/+$/, "");
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "Desa Jarak <notifikasi@mail.desajarak.my.id>";

const BATCH_SIZE = 20;
const MAX_BATCHES = 3;
// Stay under Resend's request rate limit.
const PAUSE_BETWEEN_SENDS_MS = 250;

function secretKey(): string {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) {
    const parsed = JSON.parse(keys) as Record<string, string>;
    if (parsed.default) return parsed.default;
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", secretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

type OutboxRow = {
  id: number;
  kind: "interest_offer" | "interest_request" | "offer_received" | "offer_decided" | "new_message";
  payload: Record<string, unknown>;
  attempts: number;
  email: string | null;
  recipient_name: string;
  notify: boolean;
  unsubscribe_token: string | null;
};

type Outcome = "sent" | "retry" | "failed" | "skipped";

type Email = { template: string; variables: Record<string, string> };

// Template variables are inserted with {{{ }}}, which does not escape HTML,
// so user text must not carry tags. Only < and > are replaced: user text is
// never placed inside an attribute, and the same values appear in the subject
// line, where &amp; or &#39; would show up literally.
function esc(value: unknown, fallback = "-"): string {
  const text = typeof value === "string" ? value.trim() : value == null ? "" : String(value);
  if (!text) return fallback;
  return text.slice(0, 300).replaceAll("<", "‹").replaceAll(">", "›");
}

// Conversation ids come from the database, but they go into a URL: accept a
// UUID only.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dashboardFor(kind: OutboxRow["kind"]): string {
  // Offer owners are "usaha"/"bumdes" and use /usaha; request owners are "mitra".
  return kind === "interest_offer" || kind === "offer_decided"
    ? `${SITE_URL}/usaha`
    : `${SITE_URL}/mitra`;
}

function buildEmail(row: OutboxRow, unsubscribeUrl: string): Email {
  const p = row.payload;
  const common = {
    RECIPIENT_NAME: esc(row.recipient_name, "Bapak/Ibu"),
    DASHBOARD_URL: dashboardFor(row.kind),
    STOP_URL: unsubscribeUrl,
  };

  switch (row.kind) {
    case "interest_offer": {
      const d = (p.details ?? {}) as Record<string, unknown>;
      return {
        template: "minat-penawaran",
        variables: {
          ...common,
          LISTING_TITLE: esc(p.listing_title, "penawaran Anda"),
          INTERESTED_NAME: esc(p.interested_name, "Seorang pembeli"),
          QUANTITY: esc(d.quantity),
          NEEDED_DATE: esc(d.neededDate),
          DELIVERY_LOCATION: esc(d.deliveryLocation),
        },
      };
    }
    case "interest_request":
      return {
        template: "minat-permintaan",
        variables: {
          ...common,
          LISTING_TITLE: esc(p.listing_title, "permintaan Anda"),
          INTERESTED_NAME: esc(p.interested_name, "Seorang pelaku usaha"),
        },
      };
    case "offer_received":
      return {
        template: "penawaran-masuk",
        variables: {
          ...common,
          OFFER_TITLE: esc(p.offer_title, "komoditas"),
          REQUEST_TITLE: esc(p.request_title, "permintaan Anda"),
          SELLER_NAME: esc(p.seller_name, "Seorang pelaku usaha"),
        },
      };
    case "offer_decided": {
      const shared = {
        RECIPIENT_NAME: common.RECIPIENT_NAME,
        STOP_URL: common.STOP_URL,
        OFFER_TITLE: esc(p.offer_title, "komoditas"),
        REQUEST_TITLE: esc(p.request_title, "permintaan mitra"),
        BUYER_NAME: esc(p.buyer_name, "Mitra pembeli"),
      };
      // Each template gets exactly the variables it declares: the accepted
      // email links to the dashboard, the rejected one to the directory.
      return p.decision === "accepted"
        ? { template: "penawaran-diterima", variables: { ...shared, DASHBOARD_URL: common.DASHBOARD_URL } }
        : { template: "penawaran-ditolak", variables: { ...shared, DIRECTORY_URL: `${SITE_URL}/direktori` } };
    }
    case "new_message": {
      const conversationId = String(p.conversation_id ?? "");
      const unread = Number(p.unread ?? 1);
      return {
        template: "pesan-baru",
        variables: {
          RECIPIENT_NAME: common.RECIPIENT_NAME,
          STOP_URL: common.STOP_URL,
          SENDER_NAME: esc(p.sender_name, "Seorang pengguna"),
          LISTING_TITLE: esc(p.listing_title, "listing Anda"),
          UNREAD_TEXT: `${Number.isFinite(unread) && unread > 1 ? unread : 1} pesan belum dibaca`,
          MESSAGE_PREVIEW: esc(p.preview),
          CHAT_URL: UUID_RE.test(conversationId) ? `${SITE_URL}/pesan/${conversationId}` : `${SITE_URL}/pesan`,
        },
      };
    }
  }
}

async function send(row: OutboxRow): Promise<{ outcome: Outcome; resendId?: string; error?: string }> {
  if (!row.notify || !row.email || !row.unsubscribe_token) {
    return { outcome: "skipped", error: "Penerima berhenti berlangganan atau email belum terverifikasi." };
  }

  const unsubscribeUrl = `${SITE_URL}/berhenti-notifikasi?token=${row.unsubscribe_token}`;
  const email = buildEmail(row, unsubscribeUrl);

  let res: Response;
  try {
    // REST instead of the SDK: the status code decides whether to retry.
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        // One key per outbox row: a retry of the same row cannot send twice.
        "Idempotency-Key": `notifikasi/${row.id}`,
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [row.email],
        template: { id: email.template, variables: email.variables },
        headers: { "List-Unsubscribe": `<${unsubscribeUrl}>` },
        tags: [{ name: "kind", value: row.kind }],
      }),
    });
  } catch (err) {
    return { outcome: "retry", error: `Jaringan: ${err instanceof Error ? err.message : String(err)}` };
  }

  const body = await res.json().catch(() => ({})) as { id?: string; message?: string; name?: string };
  if (res.ok && body.id) {
    return { outcome: "sent", resendId: body.id };
  }

  const error = `${res.status} ${body.name ?? ""} ${body.message ?? ""}`.trim();
  // 429 and 5xx are temporary. Other 4xx (bad template variable, unverified
  // domain, idempotency conflict) will not fix themselves.
  if (res.status === 429 || res.status >= 500) {
    return { outcome: "retry", error };
  }
  return { outcome: "failed", error };
}

function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  if (!sameSecret(req.headers.get("x-worker-secret") ?? "", WORKER_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!RESEND_API_KEY) {
    console.error("RESEND_API_KEY belum diisi; outbox tidak diproses.");
    return Response.json({ error: "RESEND_API_KEY missing" }, { status: 500 });
  }

  const totals: Record<Outcome, number> = { sent: 0, retry: 0, failed: 0, skipped: 0 };

  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { data, error } = await supabase.rpc("claim_email_notifications", { p_limit: BATCH_SIZE });
    if (error) {
      console.error("claim_email_notifications gagal:", error.message);
      return Response.json({ error: error.message, ...totals }, { status: 500 });
    }

    const rows = (data ?? []) as OutboxRow[];
    for (const row of rows) {
      const result = await send(row);
      totals[result.outcome]++;
      if (result.outcome === "sent") {
        console.log(`outbox ${row.id} (${row.kind}) terkirim: ${result.resendId}`);
      } else {
        console.warn(`outbox ${row.id} (${row.kind}) ${result.outcome}: ${result.error}`);
      }

      const { error: finishError } = await supabase.rpc("finish_email_notification", {
        p_id: row.id,
        p_outcome: result.outcome,
        p_resend_id: result.resendId ?? null,
        p_error: result.error ?? null,
      });
      if (finishError) {
        console.error(`finish_email_notification(${row.id}) gagal:`, finishError.message);
      }
      await sleep(PAUSE_BETWEEN_SENDS_MS);
    }

    if (rows.length < BATCH_SIZE) break;
  }

  return Response.json(totals);
});
