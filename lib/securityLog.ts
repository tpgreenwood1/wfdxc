import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import {
  DAILY_NEW_ROW_CAP,
  FAILURE_WINDOW_MINUTES,
  MAX_ATTEMPT_ROWS,
  MAX_DISTINCT_FAILURES,
  OVER_LIMIT,
  PROBE_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_DAYS,
  USER_AGENT_MAX,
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
    userAgent: truncate(headers.get("user-agent"), USER_AGENT_MAX),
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

/** Adds one to today's counter for (kind, ip, path, school) — or, once the day has
 * DAILY_NEW_ROW_CAP rows and this would be a new one, to that kind/school's
 * OVER_LIMIT row instead (see lib/securityRules.ts). One statement, so it's one
 * round trip; the day count uses the bucket index (day is its first column). */
export async function recordSecurityEvent(
  info: RequestInfo,
  kind: SecurityEventKind,
  schoolId: string | null = null
): Promise<void> {
  await quietly(`record ${kind}`, async () => {
    const sql = db();
    await sql`
      WITH v AS (
        SELECT ${leagueDay()}::date AS day, ${kind}::text AS kind, ${info.ip}::text AS ip,
               ${info.path}::text AS path, ${schoolId}::uuid AS school_id
      ), fold AS (
        SELECT NOT EXISTS (
                 SELECT 1 FROM security_events e
                  WHERE e.day = v.day AND e.kind = v.kind AND e.ip = v.ip AND e.path = v.path
                    AND e.school_id IS NOT DISTINCT FROM v.school_id)
               AND (SELECT count(*) FROM security_events e WHERE e.day = v.day) >= ${DAILY_NEW_ROW_CAP}::int
               AS over
          FROM v
      )
      INSERT INTO security_events (day, kind, ip, country, user_agent, path, school_id)
      SELECT v.day, v.kind,
             CASE WHEN fold.over THEN ${OVER_LIMIT}::text ELSE v.ip END,
             CASE WHEN fold.over THEN NULL ELSE ${info.country}::text END,
             CASE WHEN fold.over THEN NULL ELSE ${info.userAgent}::text END,
             CASE WHEN fold.over THEN ${OVER_LIMIT}::text ELSE v.path END,
             v.school_id
        FROM v, fold
      ON CONFLICT ON CONSTRAINT security_events_bucket DO UPDATE
        SET count = security_events.count + 1,
            last_at = now(),
            country = EXCLUDED.country,
            user_agent = EXCLUDED.user_agent`;
    // Self-trimming, so the retention promise holds between db:prune runs.
    if (Math.random() < 0.02) await trimSecurityEvents();
  });
}

/** Deletes probes after PROBE_RETENTION_DAYS and everything else after
 * SECURITY_LOG_RETENTION_DAYS. */
export async function trimSecurityEvents(): Promise<void> {
  await db()`
    DELETE FROM security_events
     WHERE last_at < now() - make_interval(days => ${SECURITY_LOG_RETENTION_DAYS}::int)
        OR (kind = 'probe' AND last_at < now() - make_interval(days => ${PROBE_RETENTION_DAYS}::int))`;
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
    // Over a day old, or beyond the newest MAX_ATTEMPT_ROWS (storage guard).
    await sql`
      DELETE FROM access_attempts
       WHERE at < now() - interval '1 day'
          OR id IN (SELECT id FROM access_attempts ORDER BY at DESC OFFSET ${MAX_ATTEMPT_ROWS}::int)`;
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
