// Message templates for `notify` (API Part 3 §13.3 "Types sent at launch"; NTF-01–04, NTF-06).
//
// Plain, short, British English copy with no tracking pixels, images or link shorteners
// (integrations.md §10.2: university mail filters are strict). Every email has a plain-text
// body; the HTML body is the same text, escaped, in a minimal wrapper. The inbox and push copy
// is a title plus one or two sentences.
//
// Privacy (CLAUDE.md rule 3): templates use only the queue payload written by our own SQL
// (`private.enqueue`, 0013–0021), never names from other tables. The rendered output is sent
// to the recipient and is never logged; `notify` logs only the allow-listed request line.
// A one-time code is only ever placed in the email body, never in the inbox or push copy.
//
// integrations.md §10.2 plans React Email templates in `packages/core/emails`; until that
// package exists these string templates are the single source (reported as a follow-up).
//
// renderMessage() returns:
//   - { ok: true, content }      when the type has a template and the payload is usable;
//   - { ok: false, reason }      `no_template` (type not sent by notify, e.g. `auth.code`,
//                                which Supabase Auth sends) or `bad_payload` (a required field
//                                is missing or malformed). Both are final: notify suppresses
//                                the message rather than retrying it.

export type Payload = Readonly<Record<string, unknown>>;

export interface RenderedMessage {
  readonly subject: string;
  /** Plain-text email body (paragraphs separated by a blank line). */
  readonly text: string;
  readonly html: string;
  /** In-app inbox title (`notifications.title`, max 120). Also the push title. */
  readonly title: string;
  /** In-app inbox body (`notifications.body`, max 1000). Also the push body. */
  readonly body: string;
  /** App deep link for the inbox row, or null. */
  readonly deepLink: string | null;
}

export type RenderResult =
  | { readonly ok: true; readonly content: RenderedMessage }
  | { readonly ok: false; readonly reason: "no_template" | "bad_payload" };

export interface RenderOptions {
  /** Public web origin (WEB_URL), for invite and legal links. Null when not configured. */
  readonly webUrl: string | null;
}

interface Draft {
  readonly subject: string;
  readonly paragraphs: readonly string[];
  readonly title?: string;
  readonly body?: string;
  readonly deepLink?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Raw invite token as svc_create_invite really makes it: `private.random_token(24)` (0017), i.e.
 * 48 lower-case hex characters. Same pattern as invite-send's schema (Part 2 §9.5 still says
 * `string(43)`; reported as a spec fix, and a shared @stuco/core pattern as a follow-up).
 * The `team.invite` payload carries the token since 0021 (fn_integ #1); SQL blanks it once the
 * message is final. A payload without one falls back to "open the app" copy.
 */
export const INVITE_TOKEN = /^[0-9a-f]{32,128}$/;

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "long",
  year: "numeric",
});

// ---------- Payload readers (all tolerate missing fields; callers decide what is required) ----------

function str(payload: Payload, key: string, max = 200): string | null {
  const value = payload[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

function int(payload: Payload, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function bool(payload: Payload, key: string): boolean | null {
  const value = payload[key];
  return typeof value === "boolean" ? value : null;
}

/** "20 September 2028" in UK time, or null for a missing or invalid timestamp. */
export function formatDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : DATE_FORMAT.format(new Date(ms));
}

/** "£12.34" from minor units, or null. */
export function formatMoney(minor: number | null): string | null {
  if (minor === null || minor < 0) return null;
  return `£${(minor / 100).toFixed(2)}`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** `punch_card_template` → `punch card`; unknown or missing → `content`. */
function entityLabel(payload: Payload): string {
  const entity = str(payload, "entity", 40);
  switch (entity) {
    case "offer":
      return "offer";
    case "punch_card_template":
    case "punch_card":
      return "punch card";
    case "business":
      return "business profile";
    case "branch":
      return "branch";
    case "event":
      return "event";
    default:
      return "content";
  }
}

function link(options: RenderOptions, path: string): string | null {
  return options.webUrl === null ? null : `${options.webUrl}${path}`;
}

// ---------- HTML ----------

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toHtml(subject: string, paragraphs: readonly string[]): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 16px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return (
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">` +
    `<title>${escapeHtml(subject)}</title></head>` +
    `<body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;` +
    `line-height:1.5;color:#111111">${body}` +
    `<p style="margin:24px 0 0;font-size:13px;color:#555555">STUCO</p></body></html>`
  );
}

// ---------- Templates ----------

type Template = (payload: Payload, options: RenderOptions) => Draft | null;

const TEMPLATES: Readonly<Record<string, Template>> = {
  "verify.code": (p) => {
    const code = str(p, "code", 12);
    if (code === null || !/^\d{6}$/.test(code)) return null;
    const minutes = int(p, "expires_minutes") ?? 10;
    return {
      subject: "Your STUCO verification code",
      paragraphs: [
        `Your code is ${code}`,
        `Enter it in the STUCO app to confirm your university email address. It expires in ${minutes} minutes.`,
        "If you didn't ask for this code, you can ignore this email.",
      ],
      // Never put the code in the inbox or a push message.
      title: "Check your university email",
      body: "We've sent a verification code to your university email address.",
    };
  },

  "verify.result": (p) => {
    const result = str(p, "result", 20);
    if (result === "verified") {
      const until = formatDate(p["expires_at"]);
      return {
        subject: "You're verified",
        paragraphs: [
          "Your student status is confirmed, so student offers are now unlocked in STUCO.",
          ...(until === null ? [] : [`Your verification lasts until ${until}.`]),
        ],
        title: "You're verified",
        body: "Student offers are now unlocked.",
      };
    }
    if (result === "expired") {
      return {
        subject: "Your student verification has expired",
        paragraphs: ["Verify your university email again in the STUCO app to keep your student offers."],
        title: "Your student verification has expired",
        body: "Verify again to keep your student offers.",
      };
    }
    return null;
  },

  "verify.reminder": (p) => {
    const days = int(p, "days_left");
    if (days === null || days < 0) return null;
    return {
      subject: `Your student verification expires in ${days} ${plural(days, "day", "days")}`,
      paragraphs: ["Verify your university email again in the STUCO app to keep your student offers."],
    };
  },

  "account.device_revoked": (p) => {
    const count = Math.max(int(p, "count") ?? 1, 1);
    return {
      subject: "You've been signed out on another phone",
      paragraphs: [
        `STUCO works on up to 2 phones. Because you signed in on a new phone, we've signed you out on ${count} older ${plural(count, "phone", "phones")}.`,
        "If this wasn't you, change your sign-in details and contact us through Help in the app.",
      ],
      title: "Signed out on another phone",
      body: `We've signed you out on ${count} older ${plural(count, "phone", "phones")}.`,
    };
  },

  "account.deletion": (p) => {
    const stage = str(p, "stage", 20);
    if (stage === "requested") {
      const until = formatDate(p["cancel_until"]);
      return {
        subject: "Your STUCO account will be deleted",
        paragraphs: [
          "We've received your request to delete your STUCO account. Your account is now hidden.",
          until === null
            ? "It will be deleted permanently in 7 days. If you change your mind, sign in to STUCO before then to cancel."
            : `It will be deleted permanently after ${until}. If you change your mind, sign in to STUCO before then to cancel.`,
        ],
      };
    }
    if (stage === "cancelled") {
      return {
        subject: "Your account deletion has been cancelled",
        paragraphs: ["Your STUCO account deletion has been cancelled and your account has been restored."],
      };
    }
    return null;
  },

  "account.inactive_warning": (p) => {
    const days = int(p, "delete_after_days") ?? 30;
    return {
      subject: "Your STUCO account will be deleted soon",
      paragraphs: [
        `You haven't used STUCO for a long time, so we'll delete your account in ${days} ${plural(days, "day", "days")}.`,
        "To keep your account, just sign in before then.",
      ],
    };
  },

  "case.update": (p) => {
    const caseId = str(p, "case_id", 36);
    const resolved = bool(p, "resolved") === true;
    const deepLink = caseId !== null && UUID.test(caseId) ? `stuco://report/${caseId}` : null;
    return resolved
      ? {
          subject: "Your report has been resolved",
          paragraphs: ["We've finished looking into your report. Open STUCO to see the outcome."],
          title: "Your report has been resolved",
          body: "Open the report to see the outcome.",
          deepLink,
        }
      : {
          subject: "There's an update on your report",
          paragraphs: ["Open STUCO to see the latest update on your report."],
          title: "Update on your report",
          body: "Open the report to see the latest update.",
          deepLink,
        };
  },

  "case.business_new": (p) => {
    const urgent = str(p, "priority", 20) === "high";
    return {
      subject: urgent ? "A customer report needs a quick reply" : "New customer report",
      paragraphs: [
        urgent
          ? "A customer says your store couldn't accept a STUCO offer. Please reply as soon as you can."
          : "A customer has reported a problem.",
        "Open the STUCO Business app to read it and reply.",
      ],
      title: urgent ? "Customer report: reply needed" : "New customer report",
      body: "Open Issues to read it and reply.",
    };
  },

  "case.business_reminder": (p) => {
    const hours = int(p, "hours_left");
    const within = hours !== null && hours > 0 ? ` within ${hours} ${plural(hours, "hour", "hours")}` : "";
    return {
      subject: "Reminder: a customer report needs your reply",
      paragraphs: [`Please reply to the customer report${within}.`, "Open the STUCO Business app to reply."],
      title: "A customer report needs your reply",
      body: `Please reply${within}.`,
    };
  },

  "wallet.reward_ready": () => ({
    subject: "Your reward is ready",
    paragraphs: ["Your punch card is full. Show your QR code in store to claim your reward."],
    title: "Your reward is ready",
    body: "Your punch card is full. Show your QR code in store to claim it.",
  }),

  "content.status_changed": (p) => {
    const what = entityLabel(p);
    const status = str(p, "status", 40);
    const title = str(p, "title", 120);
    const note = str(p, "note", 500);
    const named = title === null ? `Your ${what}` : `Your ${what} "${title}"`;
    let subject: string;
    let line: string;
    switch (status) {
      case "approved":
      case "scheduled":
      case "live":
        subject = `Your ${what} has been approved`;
        line = `${named} has been approved.`;
        break;
      case "changes_requested":
        subject = `Changes requested to your ${what}`;
        line = `${named} needs a few changes before it can go live.`;
        break;
      case "rejected":
        subject = `Your ${what} wasn't approved`;
        line = `${named} wasn't approved.`;
        break;
      case "awaiting_owner":
        subject = `A new ${what} is waiting for your approval`;
        line =
          title === null
            ? `A new ${what} is waiting for your approval.`
            : `"${title}" is waiting for your approval.`;
        break;
      case "paused":
        subject = `Your ${what} has been paused`;
        line = `${named} has been paused.`;
        break;
      default:
        subject = `Your ${what} has been updated`;
        line = `There's an update on ${named.charAt(0).toLowerCase()}${named.slice(1)}.`;
    }
    return {
      subject,
      paragraphs: [
        line,
        ...(note === null ? [] : [`Note from STUCO: ${note}`]),
        "Open the STUCO Business app for details.",
      ],
      title: subject,
      body: line,
    };
  },

  "content.edited_by_stuco": (p) => {
    if (bool(p, "digest") === true) {
      return {
        subject: "STUCO made small edits to your content",
        paragraphs: [
          "We made some small edits to your content today, such as spelling or formatting.",
          "You can see every change in the version history in the STUCO Business app.",
        ],
        title: "STUCO made small edits to your content",
        body: "See the version history for details.",
      };
    }
    const what = entityLabel(p);
    const reason = str(p, "reason", 300);
    return {
      subject: `STUCO edited your ${what}`,
      paragraphs: [
        `We've edited your ${what}.`,
        ...(reason === null ? [] : [`Reason: ${reason}`]),
        "You can see the change, and restore an earlier version, in the STUCO Business app.",
      ],
      title: `STUCO edited your ${what}`,
      body: reason ?? "See the version history for details.",
    };
  },

  "billing.receipt": (p) =>
    str(p, "welcome", 40) === "founding_partner"
      ? {
          subject: "Welcome, Founding Partner",
          paragraphs: [
            "Thank you for joining STUCO as a Founding Partner. We've received your payment.",
            "Your receipt and plan details are in the STUCO Business app under Billing.",
          ],
          title: "Welcome, Founding Partner",
          body: "Your payment has been received.",
        }
      : {
          subject: "Payment received",
          paragraphs: [
            "Thank you, we've received your payment.",
            "Your receipt is in the STUCO Business app under Billing.",
          ],
          title: "Payment received",
          body: "Your receipt is under Billing.",
        },

  "billing.renewal_reminder": (p) => {
    const days = int(p, "days");
    const on = formatDate(p["renews_at"]);
    if (days === null || on === null) return null;
    return {
      subject: `Your STUCO plan renews in ${days} ${plural(days, "day", "days")}`,
      paragraphs: [
        `Your plan renews on ${on}.`,
        "You can check the price and change your plan in the STUCO Business app under Billing.",
      ],
      title: `Your plan renews on ${on}`,
      body: "Check your plan under Billing.",
    };
  },

  "billing.payment_failed": () => ({
    subject: "Your payment didn't go through",
    paragraphs: [
      "We couldn't take your latest STUCO payment.",
      "Please update your card in the STUCO Business app under Billing. We'll try again automatically.",
    ],
    title: "Your payment didn't go through",
    body: "Please update your card under Billing.",
  }),

  "billing.guarantee_extended": (p) => {
    const on = formatDate(p["new_period_end"]);
    if (on === null) return null;
    return {
      subject: "Student Guarantee: 6 free months added",
      paragraphs: [
        "STUCO didn't reach its student target in your city by the Guarantee Date, so we've moved your renewal back by 6 months, free of charge.",
        `Your plan now renews on ${on}.`,
      ],
      title: "Student Guarantee: 6 free months added",
      body: `Your plan now renews on ${on}.`,
    };
  },

  // 0021 fn_integ #10: svc_close_business queues this for every owner and manager (Appendix A §A5).
  "business.closed": (p) => {
    const name = str(p, "business_name", 80);
    const subject =
      name === null ? "Your business has been closed on STUCO" : `${name} has been closed on STUCO`;
    return {
      subject,
      paragraphs: [
        "The business account has been closed. Its offers have ended, its staff devices have been signed out, and any stamps and unclaimed rewards have expired.",
        "Owner and manager accounts are removed 30 days after closing. If you didn't expect this, contact STUCO support.",
      ],
      title: subject,
      body: "Its offers have ended and staff devices have been signed out.",
    };
  },

  "appeal.received": (p) => {
    const by = formatDate(p["reply_due_at"]);
    return {
      subject: "We've received your appeal",
      paragraphs: [
        "Thank you, we've received your appeal. Someone who wasn't involved in the original decision will review it.",
        by === null ? "We'll send you a written reply." : `We'll send you a written reply by ${by}.`,
      ],
      title: "We've received your appeal",
      body: by === null ? "We'll send you a written reply." : `We'll reply by ${by}.`,
    };
  },

  "appeal.decided": () => ({
    subject: "Your appeal has been decided",
    paragraphs: ["We've decided your appeal. Open STUCO to read the outcome and our written reply."],
    title: "Your appeal has been decided",
    body: "Open the appeal to read our written reply.",
  }),

  "privacy_complaint.acknowledged": () => ({
    subject: "We've received your privacy complaint",
    paragraphs: [
      "Thank you for contacting us. We're looking into your privacy complaint and will send you a written outcome.",
    ],
  }),

  "privacy_complaint.outcome": () => ({
    subject: "The outcome of your privacy complaint",
    paragraphs: [
      "We've finished looking into your privacy complaint and our written outcome is ready.",
      "If you're not satisfied with how we handled it, you can complain to the Information Commissioner's Office (ico.org.uk).",
    ],
  }),

  "team.invite": (p, options) => {
    const kind = str(p, "kind", 40);
    const token = str(p, "token", 128);
    const expires = formatDate(p["expires_at"]);
    let subject: string;
    let path: string;
    switch (kind) {
      case "claim_business":
        subject = "Claim your business on STUCO";
        path = "/business/claim/";
        break;
      case "manager":
        subject = "You've been invited to help manage a business on STUCO";
        path = "/business/join/";
        break;
      case "owner_handover":
        subject = "You've been asked to take over a business on STUCO";
        path = "/business/join/";
        break;
      default:
        return null;
    }
    const url = token !== null && INVITE_TOKEN.test(token) ? link(options, `${path}${token}`) : null;
    return {
      subject,
      paragraphs: [
        url === null
          ? "Open the STUCO Business app and sign in with this email address to accept."
          : `Accept the invitation here: ${url}`,
        ...(expires === null ? [] : [`This invitation expires on ${expires}.`]),
        "If you weren't expecting this, you can ignore this email.",
      ],
    };
  },

  "team.join_request": (p) => {
    const branch = str(p, "branch_name", 120);
    const requester = str(p, "requester", 120);
    const who = requester ?? "Someone";
    const what = branch === null ? "a new branch" : `"${branch}"`;
    return {
      subject: "A branch has asked to join your business",
      paragraphs: [
        `${who} has asked to add ${what} to your business on STUCO.`,
        "Open the STUCO Business app to approve or decline the request.",
      ],
      title: "A branch has asked to join your business",
      body: "Open Team to approve or decline the request.",
    };
  },

  "team.join_decided": (p) => {
    const approved = bool(p, "approved");
    if (approved === null) return null;
    return approved
      ? {
          subject: "Your request to join was approved",
          paragraphs: [
            "Your branch has been added to the business. Open the STUCO Business app to get started.",
          ],
          title: "Your request to join was approved",
          body: "Your branch has been added.",
        }
      : {
          subject: "Your request to join was declined",
          paragraphs: ["The business owner declined your request to add your branch."],
          title: "Your request to join was declined",
          body: "The owner declined your request.",
        };
  },

  // 0022 business-team (BP-24, D63): svc_remove_team_member queues this for the person removed.
  "team.removed": (p) => {
    const name = str(p, "business_name", 80);
    const business = name ?? "a business";
    return {
      subject: `You've been removed from ${business} on STUCO`,
      paragraphs: [
        `An owner removed your access to ${business}. You can no longer manage its offers or staff devices.`,
        "If you think this is a mistake, contact the business owner.",
      ],
      title: "You've been removed from a business",
      body: `You no longer have access to ${business}.`,
    };
  },

  // 0022 business-team (BP-24, D63): inbox only, for the other owners.
  "team.member_removed": (p) => {
    const role = str(p, "role", 20);
    const who = role === "owner" ? "An owner" : role === "manager" ? "A manager" : "A team member";
    return {
      subject: "Team member removed",
      paragraphs: [`${who} was removed from your team. Their offers stay with the business.`],
      title: "Team member removed",
      body: `${who} was removed from your team. Their offers stay with the business.`,
    };
  },

  // 0022 business-team (ADM-69, D65): an admin added a branch for the business.
  "branch.added_by_stuco": (p) => {
    const branch = str(p, "branch_name", 60);
    const business = str(p, "business_name", 80);
    const subject =
      branch !== null && business !== null
        ? `STUCO added ${branch} to ${business}`
        : "STUCO added a location to your business";
    return {
      subject,
      paragraphs: ["We've added this location to your account. Check its details in the Business portal."],
      title: subject,
      body: "Check the new location's details in the Business portal.",
    };
  },

  "partner.statement": (p) => {
    const amount = formatMoney(int(p, "amount_minor"));
    return {
      subject: "Your STUCO partner payout has been sent",
      paragraphs: [
        amount === null ? "We've sent your partner payout." : `We've sent your partner payout of ${amount}.`,
        "Your statement is available in your partner account.",
      ],
    };
  },

  "legal.terms_change": (p, options) => {
    const on = formatDate(p["effective_at"]);
    const url = link(options, "/legal/terms");
    return {
      subject: "We're updating our terms",
      paragraphs: [
        on === null
          ? "We're updating our terms."
          : `We're updating our terms. The new version takes effect on ${on}.`,
        url === null ? "You can read them in the STUCO app under Legal." : `You can read them here: ${url}`,
      ],
      title: "We're updating our terms",
      body: on === null ? "Read the new terms under Legal." : `The new terms take effect on ${on}.`,
    };
  },

  "admin.privacy_complaint_ack_due": (p) => {
    const due = formatDate(p["ack_due_at"]);
    return {
      subject: "Privacy complaint: acknowledgement due",
      paragraphs: [
        due === null
          ? "A privacy complaint has not been acknowledged yet."
          : `A privacy complaint has not been acknowledged yet. The deadline is ${due}.`,
        "Open the privacy complaints register in the admin console to acknowledge it.",
      ],
    };
  },

  // BP-45 / D48: `private.job_case_deadlines` (0022 §CRON) escalates a case the business has not
  // replied to by its 48 h deadline. Payload `{ case_id, priority }` (ids only); essential email
  // to active super_admin, moderator and support admins.
  "admin.case_escalated": (p) => {
    const caseId = str(p, "case_id", 36);
    if (caseId === null || !UUID.test(caseId)) return null;
    const urgent = str(p, "priority", 20) === "high";
    return {
      subject: "Customer report: business has not replied",
      paragraphs: [
        "A business has not replied to a customer report within 48 hours.",
        ...(urgent ? ["It is marked high priority."] : []),
        "Open the case in the admin console to decide what happens next, for example pausing the offer.",
      ],
    };
  },

  // D47 / BP-104 (ADM-74 email workflow at launch; the admin screen is P1b): `svc_submit_appeal`
  // (0022) tells STUCO about every new appeal. Payload `{ appeal_id, appellant_type,
  // subject_type, reply_due_at }` (ids and codes only, never the appeal text); essential email to
  // active super_admin and support admins.
  "admin.appeal_received": (p) => {
    const appealId = str(p, "appeal_id", 36);
    if (appealId === null || !UUID.test(appealId)) return null;
    const by = formatDate(p["reply_due_at"]);
    const who = str(p, "appellant_type", 20) === "partner" ? "A partner" : "A business";
    return {
      subject: "New appeal: written reply due",
      paragraphs: [
        `${who} has appealed a decision.`,
        by === null ? "A written reply is due within 10 working days." : `A written reply is due by ${by}.`,
        "Find the appeal in the admin console. Someone who wasn't involved in the original decision should review it.",
      ],
    };
  },

  // ADM-33 / Flow 27 (integration §9.3, G3): one-off launch email to waitlist entries that
  // ticked the launch alert, queued by `admin_send_waitlist_launch_alert` (0022). Payload
  // `{ city_name, city_slug, waitlist_id }` (the entry id is for the send-time consent check
  // only, never rendered), plus `email` for guest entries (recipient-less rows are sent to
  // the payload address and the payload is blanked once final). Email only, no tracking.
  "waitlist.launch_alert": (p, options) => {
    const city = str(p, "city_name", 80);
    const slug = str(p, "city_slug", 60);
    if (city === null || slug === null || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
    const url = link(options, `/${slug}`);
    return {
      subject: `STUCO is live in ${city}`,
      paragraphs: [
        url === null
          ? `You asked us to tell you when STUCO launched in ${city}. It's live now: get the STUCO app to see student offers near you.`
          : `You asked us to tell you when STUCO launched in ${city}. It's live now: get the app or visit ${url} to see student offers near you.`,
        "This is a one-off email because you joined the waitlist. We won't email you about the waitlist again.",
      ],
      title: `STUCO is live in ${city}`,
      body: "Student offers near you are live now.",
    };
  },
};

/** Message types notify has a template for (exported for tests and the coverage check). */
export const TEMPLATE_TYPES: readonly string[] = Object.keys(TEMPLATES);

/** Renders one message. Never throws for bad input. */
export function renderMessage(typeKey: string, payload: Payload, options: RenderOptions): RenderResult {
  const template = Object.hasOwn(TEMPLATES, typeKey) ? TEMPLATES[typeKey] : undefined;
  if (template === undefined) return { ok: false, reason: "no_template" };
  const draft = template(payload, options);
  if (draft === null) return { ok: false, reason: "bad_payload" };
  const title = (draft.title ?? draft.subject).slice(0, 120);
  const body = (draft.body ?? draft.paragraphs[0] ?? draft.subject).slice(0, 1000);
  return {
    ok: true,
    content: {
      subject: draft.subject,
      text: `${draft.paragraphs.join("\n\n")}\n\nSTUCO`,
      html: toHtml(draft.subject, draft.paragraphs),
      title,
      body,
      deepLink: draft.deepLink ?? null,
    },
  };
}
