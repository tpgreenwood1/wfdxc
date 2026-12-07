import { timingSafeEqual } from "crypto";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { BLOCKED_MESSAGE } from "./blockedMessage";
import { getSchoolBySlug, normaliseAccessCode, type School } from "./schools";
import {
  attemptHash,
  clearFailedAttempts,
  isBlocked,
  recordFailedAttempt,
  recordSecurityEvent,
  requestInfo,
  touchSchoolActivity,
} from "./securityLog";

/**
 * Teacher access to /school/[slug] is a plain cookie holding the school's current
 * access code, compared against the DB on every request. No signing secret needed:
 * the cookie is only as good as the code itself, and regenerating the code (admin)
 * immediately invalidates every device that was unlocked with the old one.
 */
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;
export const LAST_SCHOOL_COOKIE = "xc_last_school";

function accessCookieName(schoolId: string) {
  return `xc_school_${schoolId}`;
}

function codesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/** Checks a code the teacher typed (or that came in on their join link). */
export function isCorrectCode(school: School, input: string): boolean {
  return codesMatch(normaliseAccessCode(input), school.accessCode);
}

export { BLOCKED_MESSAGE };

export type CodeCheck = "ok" | "wrong" | "blocked";

/** Every place a teacher types or follows a school code goes through here: applies
 * the guessing limit (distinct wrong codes per IP per school — see
 * lib/securityRules.ts) and records the outcome in the security log. A blocked IP is
 * refused even with the right code; a new code or the admin's Unblock clears it. */
export async function checkSchoolCode(
  school: School,
  input: string,
  path: string,
  requestHeaders: { get(name: string): string | null } = headers()
): Promise<CodeCheck> {
  const info = requestInfo(requestHeaders, path);
  if (await isBlocked("school", info.ip, school.id)) {
    await recordSecurityEvent(info, "school_code_blocked", school.id);
    return "blocked";
  }
  if (isCorrectCode(school, input)) {
    await Promise.all([
      recordSecurityEvent(info, "school_unlocked", school.id),
      clearFailedAttempts({ scope: "school", ip: info.ip, schoolId: school.id }),
    ]);
    return "ok";
  }
  await Promise.all([
    recordSecurityEvent(info, "school_code_wrong", school.id),
    recordFailedAttempt(
      "school",
      info.ip,
      await attemptHash(`${school.id}:${normaliseAccessCode(input)}`),
      school.id
    ),
  ]);
  return "wrong";
}

export function hasSchoolAccess(school: School): boolean {
  const value = cookies().get(accessCookieName(school.id))?.value;
  return !!value && codesMatch(value, school.accessCode);
}

/** For server actions: resolves the school and throws unless this device is unlocked. */
export async function requireSchoolAccess(slug: string): Promise<School> {
  const school = await getSchoolBySlug(slug);
  if (school && !hasSchoolAccess(school)) {
    await recordSecurityEvent(requestInfo(headers(), `/school/${slug}`), "school_access_expired", school.id);
  }
  if (!school || !hasSchoolAccess(school)) {
    throw new Error("Your access to this school has expired — reload the page and enter your school code.");
  }
  return school;
}

/** For school pages: 404s on an unknown slug; hasAccess=false means render the code
 * gate instead of the page content. */
export async function loadSchoolForPage(
  slug: string
): Promise<{ school: School; hasAccess: boolean }> {
  const school = await getSchoolBySlug(slug);
  if (!school) notFound();
  const hasAccess = hasSchoolAccess(school);
  if (hasAccess) await touchSchoolActivity(school.id);
  return { school, hasAccess };
}

type CookieWriter = {
  set: (name: string, value: string, options: Record<string, unknown>) => unknown;
};

/** Only callable from a server action or route handler (Next 14 restriction on
 * setting cookies). Route handlers returning their own NextResponse should pass
 * `response.cookies` so the cookies ride on that response. */
export function grantSchoolAccess(
  school: School,
  store: CookieWriter = cookies()
): void {
  const secure = process.env.NODE_ENV === "production";
  store.set(accessCookieName(school.id), school.accessCode, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: ONE_YEAR_SECONDS,
    path: "/",
  });
  // Not a credential — only drives the "My school" shortcut on the home page/nav.
  store.set(LAST_SCHOOL_COOKIE, school.slug, {
    secure,
    sameSite: "lax",
    maxAge: ONE_YEAR_SECONDS,
    path: "/",
  });
}
