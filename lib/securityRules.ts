/**
 * Pure rules for the security log and the guessing limit (lib/securityLog.ts does the
 * DB work). Edge-safe: no Node APIs, so middleware.ts can use it too.
 */

/** Distinct wrong codes/passwords from one IP (per school, for school codes) before
 * that IP is refused. Distinct, so a teacher retyping the same typo only counts once. */
export const MAX_DISTINCT_FAILURES = 10;
/** How long a failure counts towards the limit, from the last time it was tried. */
export const FAILURE_WINDOW_MINUTES = 60;
/** security_events rows older than this are deleted (auto-trim and db:prune). */
export const SECURITY_LOG_RETENTION_DAYS = 90;
/** Probes are the bulk of the log and the least useful later, so they go sooner. */
export const PROBE_RETENTION_DAYS = 30;

/**
 * Storage guard (Neon space is limited): at most this many new security_events rows a
 * day. After that, a new (kind, ip, path) is folded into one OVER_LIMIT row per kind
 * and school — still counted, just without the IP/path detail — while rows that
 * already exist keep counting. Caps the log at roughly
 * DAILY_NEW_ROW_CAP × retention × ~450 bytes (about 20 MB) even under a flood.
 */
export const DAILY_NEW_ROW_CAP = 500;
export const OVER_LIMIT = "(over daily limit)";
/** access_attempts is also trimmed to this many rows, oldest first (~2 MB). */
export const MAX_ATTEMPT_ROWS = 5000;
/** Browser descriptions are cut to this many characters. */
export const USER_AGENT_MAX = 150;

export type SecurityEventKind =
  | "admin_access" // successful admin sign-in, at most once per device per day
  | "admin_bad_password" // right username, wrong password
  | "admin_bad_username"
  | "admin_blocked" // refused by the guessing limit
  | "school_unlocked"
  | "school_code_wrong"
  | "school_code_blocked"
  | "school_access_expired" // a school action without a valid cookie (often an old code)
  | "token_invalid" // an unknown /submit or /hub link
  | "probe"; // a request for a path the site doesn't have (/wp-admin, /.env, ...)

export const SECURITY_EVENT_LABELS: Record<SecurityEventKind, string> = {
  admin_access: "Admin signed in",
  admin_bad_password: "Admin: wrong password",
  admin_bad_username: "Admin: wrong username",
  admin_blocked: "Admin: blocked (too many tries)",
  school_unlocked: "School code accepted",
  school_code_wrong: "School code wrong",
  school_code_blocked: "School code: blocked (too many tries)",
  school_access_expired: "School access expired",
  token_invalid: "Unknown entry link",
  probe: "Probe for missing page",
};

type HeaderReader = { get(name: string): string | null };

/** Vercel sets x-real-ip / x-forwarded-for itself (clients can't spoof them there). */
export function clientIp(headers: HeaderReader): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

/** Path only (never the query string — the teacher link carries ?code=), capped. */
export function cleanPath(path: string): string {
  const noQuery = path.split(/[?#]/)[0] || "/";
  return noQuery.length > 200 ? noQuery.slice(0, 200) + "…" : noQuery;
}

export function truncate(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  return value.length > max ? value.slice(0, max) + "…" : value;
}

/** Calendar day in the league's timezone, YYYY-MM-DD. */
export function leagueDay(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}

/** Path rewrite for Vercel Web Analytics: drops the query string (the teacher link's
 * ?code=) and the secret part of per-race / hub links. Admin pages aren't counted —
 * the security log covers those. Returns null to drop the page view. */
export function redactAnalyticsUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const path = parsed.pathname;
  if (path === "/admin" || path.startsWith("/admin/")) return null;
  const redacted = path
    .replace(/^\/submit\/[^/]+/, "/submit/[token]")
    .replace(/^\/hub\/[^/]+/, "/hub/[token]");
  return `${parsed.origin}${redacted}`;
}

/** Constant-time comparison for equal-length strings; false for unequal lengths. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
