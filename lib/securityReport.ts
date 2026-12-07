import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  FAILURE_WINDOW_MINUTES,
  MAX_DISTINCT_FAILURES,
  type SecurityEventKind,
} from "./securityRules";

/** Reads for the admin Security tab (app/admin/security/page.tsx). */

export const REPORT_DAYS = 30;

export type Blocked = { scope: string; ip: string; schoolId: string | null; school: string | null; tries: number; lastAt: Date | string };
export type KindTotal = { kind: SecurityEventKind; total: number; ips: number };
export type AdminRow = { day: string; kind: SecurityEventKind; ip: string; country: string | null; userAgent: string | null; count: number };
export type SchoolRow = { school: string; unlocked: number; wrong: number; blocked: number; expired: number; ips: number };
export type ProbePath = { path: string; total: number; ips: number };
export type LogSize = { events: number; attempts: number; bytes: number; today: number };
export type ProbeIp = { ip: string; country: string | null; userAgent: string | null; total: number; paths: number };

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await getDb().execute(query);
  return result.rows as T[];
}

export async function getSecurityReport() {
  // ::int matters: an untyped parameter makes Postgres read this as date - date.
  const since = sql`(now() AT TIME ZONE 'Europe/London')::date - ${REPORT_DAYS}::int`;
  const [blocked, totals, admin, schoolCodes, probePaths, probeIps, [size]] = await Promise.all([
    rows<Blocked>(sql`
      SELECT a.scope, a.ip, a.school_id AS "schoolId", s.name AS school,
             count(*)::int AS tries, max(a.at) AS "lastAt"
        FROM access_attempts a LEFT JOIN schools s ON s.id = a.school_id
       WHERE a.at > now() - make_interval(mins => ${FAILURE_WINDOW_MINUTES}::int)
       GROUP BY a.scope, a.ip, a.school_id, s.name
      HAVING count(*) >= ${MAX_DISTINCT_FAILURES}::int
       ORDER BY max(a.at) DESC`),
    rows<KindTotal>(sql`
      SELECT kind, sum(count)::int AS total, count(DISTINCT ip)::int AS ips
        FROM security_events WHERE day >= ${since}
       GROUP BY kind ORDER BY kind`),
    rows<AdminRow>(sql`
      SELECT day::text, kind, ip, country, user_agent AS "userAgent", sum(count)::int AS count
        FROM security_events
       WHERE day >= ${since} AND kind LIKE 'admin%'
       GROUP BY day, kind, ip, country, user_agent
       ORDER BY day DESC, kind LIMIT 100`),
    rows<SchoolRow>(sql`
      SELECT coalesce(s.name, '(deleted school)') AS school,
             coalesce(sum(e.count) FILTER (WHERE e.kind = 'school_unlocked'), 0)::int AS unlocked,
             coalesce(sum(e.count) FILTER (WHERE e.kind = 'school_code_wrong'), 0)::int AS wrong,
             coalesce(sum(e.count) FILTER (WHERE e.kind = 'school_code_blocked'), 0)::int AS blocked,
             coalesce(sum(e.count) FILTER (WHERE e.kind = 'school_access_expired'), 0)::int AS expired,
             count(DISTINCT e.ip) FILTER (WHERE e.kind <> 'school_unlocked')::int AS ips
        FROM security_events e LEFT JOIN schools s ON s.id = e.school_id
       WHERE e.day >= ${since} AND e.kind LIKE 'school%'
       GROUP BY s.name ORDER BY wrong DESC, blocked DESC, school`),
    rows<ProbePath>(sql`
      SELECT path, sum(count)::int AS total, count(DISTINCT ip)::int AS ips
        FROM security_events WHERE day >= ${since} AND kind IN ('probe', 'token_invalid')
       GROUP BY path ORDER BY total DESC LIMIT 20`),
    rows<ProbeIp>(sql`
      SELECT ip, max(country) AS country, max(user_agent) AS "userAgent",
             sum(count)::int AS total, count(DISTINCT path)::int AS paths
        FROM security_events WHERE day >= ${since} AND kind = 'probe'
       GROUP BY ip ORDER BY total DESC LIMIT 15`),
    rows<LogSize>(sql`
      SELECT (SELECT count(*) FROM security_events)::int AS events,
             (SELECT count(*) FROM access_attempts)::int AS attempts,
             (SELECT count(*) FROM security_events
               WHERE day = (now() AT TIME ZONE 'Europe/London')::date)::int AS today,
             (pg_total_relation_size('security_events') + pg_total_relation_size('access_attempts')
               + pg_total_relation_size('school_activity'))::bigint::float8 AS bytes`),
  ]);
  return { blocked, totals, admin, schoolCodes, probePaths, probeIps, size };
}
