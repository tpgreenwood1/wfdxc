import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import {
  FAILURE_WINDOW_MINUTES,
  MAX_DISTINCT_FAILURES,
  SECURITY_LOG_RETENTION_DAYS,
  cleanPath,
  clientIp,
  leagueDay,
  truncate,
  type SecurityEventKind,
} from "./securityRules";

/**
 * Security log, guessing limit and school "last seen" — see the tables at the end of
 * db/schema.ts. Edge-safe (middleware.ts uses it), so this talks to Neon over its HTTP
 * driver rather than db/client.ts's WebSocket pool; every statement is a single query,
 * no transactions needed.
 *
 * Nothing here may break a page: writes swallow their errors, and the limit check
 * fails open (a DB hiccup must not lock a teacher out on race day).
 */

let _sql: NeonQueryFunction<false, false> | null = null;
function db(): NeonQueryFunction<false, false> {
  if (!_sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    _sql = neon(url);
  }
  return _sql;
}

type HeaderReader = { get(name: string): string | null };

export type RequestInfo = {
  ip: string;
  country: string | null;
  userAgent: string | null;
  path: string;
};

export function requestInfo(headers: HeaderReader, path: string): RequestInfo {
  return {
    ip: clientIp(headers),
    country: truncate(headers.get("x-vercel-ip-country"), 8),
    userAgent: truncate(headers.get("user-agent"), 300),
    path: cleanPath(path),
  };
}

export type AttemptScope = "admin" | "school";

async function quietly(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`security log: ${what} failed`, err);
  }
}

/** Adds one to today's counter for (kind, ip, path, school). */
export async function recordSecurityEvent(
  info: RequestInfo,
  kind: SecurityEventKind,
  schoolId: string | null = null
): Promise<void> {
  await quietly(`record ${kind}`, async () => {
    const sql = db();
    await sql`
      INSERT INTO security_events (day, kind, ip, country, user_agent, path, school_id)
      VALUES (${leagueDay()}::date, ${kind}, ${info.ip}, ${info.country}, ${info.userAgent},
              ${info.path}, ${schoolId}::uuid)
      ON CONFLICT ON CONSTRAINT security_events_bucket DO UPDATE
        SET count = security_events.count + 1,
            last_at = now(),
            country = EXCLUDED.country,
            user_agent = EXCLUDED.user_agent`;
    // Self-trimming, so the 90-day promise holds between db:prune runs.
    if (Math.random() < 0.02) {
      await sql`
        DELETE FROM security_events
         WHERE last_at < now() - make_interval(days => ${SECURITY_LOG_RETENTION_DAYS}::int)`;
    }
  });
}

/** True once this IP has tried too many different wrong codes/passwords recently
 * (for a school code: against that school). Fails open. */
export async function isBlocked(
  scope: AttemptScope,
  ip: string,
  schoolId: string | null = null
): Promise<boolean> {
  try {
    const rows = await db()`
      SELECT count(*)::int AS n FROM access_attempts
       WHERE scope = ${scope} AND ip = ${ip}
         AND school_id IS NOT DISTINCT FROM ${schoolId}::uuid
         AND at > now() - make_interval(mins => ${FAILURE_WINDOW_MINUTES}::int)`;
    return (rows[0]?.n as number) >= MAX_DISTINCT_FAILURES;
  } catch (err) {
    console.error("security log: isBlocked failed", err);
    return false;
  }
}

/** Records a wrong attempt. The same attempt again only refreshes its time, so
 * retyping one typo never adds up to a block. */
export async function recordFailedAttempt(
  scope: AttemptScope,
  ip: string,
  attemptHash: string,
  schoolId: string | null = null
): Promise<void> {
  await quietly("record attempt", async () => {
    const sql = db();
    await sql`
      INSERT INTO access_attempts (scope, school_id, ip, attempt_hash)
      VALUES (${scope}, ${schoolId}::uuid, ${ip}, ${attemptHash})
      ON CONFLICT ON CONSTRAINT access_attempts_distinct DO UPDATE SET at = now()`;
    await sql`DELETE FROM access_attempts WHERE at < now() - interval '1 day'`;
  });
}

/** Unblocks: after a success from that IP, a new school code (every IP for that
 * school), or the admin's Unblock button. */
export async function clearFailedAttempts(opts: {
  scope: AttemptScope;
  ip?: string;
  schoolId?: string | null;
}): Promise<void> {
  await quietly("clear attempts", async () => {
    const ip = opts.ip ?? null;
    const schoolId = opts.schoolId ?? null;
    await db()`
      DELETE FROM access_attempts
       WHERE scope = ${opts.scope}
         AND (${ip}::text IS NULL OR ip = ${ip})
         AND school_id IS NOT DISTINCT FROM ${schoolId}::uuid`;
  });
}

/** Notes that a teacher has the school's pages open (at most one write per 10 min). */
export async function touchSchoolActivity(schoolId: string): Promise<void> {
  await quietly("school activity", async () => {
    await db()`
      INSERT INTO school_activity (school_id) VALUES (${schoolId}::uuid)
      ON CONFLICT (school_id) DO UPDATE SET last_seen_at = now()
       WHERE school_activity.last_seen_at < now() - interval '10 minutes'`;
  });
}

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** HMAC-SHA256 hex (Web Crypto, so it works in middleware too). Used to tell attempts
 * apart without storing them, and to sign the admin "seen today" cookie. */
export async function hmacHex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key || "-"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return toHex(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message)));
}

/** Short fingerprint of a wrong attempt. Keyed with the admin password so the table
 * alone can't be used to recover what was typed. */
export async function attemptHash(attempt: string): Promise<string> {
  return (await hmacHex(process.env.ADMIN_PASSWORD ?? "", `attempt:${attempt}`)).slice(0, 24);
}
