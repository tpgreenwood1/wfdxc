import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import {
  attemptHash,
  clearFailedAttempts,
  hmacHex,
  isBlocked,
  recordFailedAttempt,
  recordSecurityEvent,
  requestInfo,
} from "@/lib/securityLog";
import { leagueDay, safeEqual } from "@/lib/securityRules";

export const config = {
  matcher: [
    "/admin/:path*",
    // Everything else the site doesn't serve (/wp-login.php, /.env, ...) — logged as a
    // probe, then passed through to the normal 404. "/" and real sections are skipped.
    // Browsers' own icon/robots requests are skipped too — they're not probes.
    "/((?!_next/|_vercel/|admin|results|standings|stats|school|submit|hub|help|privacy|favicon\\.ico|robots\\.txt|apple-touch-icon).+)",
  ],
};

/** Set after a successful sign-in: lets later admin requests that day skip the
 * guessing-limit lookup and the access log. Signed with the admin password, so it
 * can't be forged; it never replaces the Basic Auth check itself. */
const ADMIN_SEEN_COOKIE = "xc_admin_seen";

export async function middleware(request: NextRequest, event: NextFetchEvent) {
  const path = request.nextUrl.pathname;
  if (path !== "/admin" && !path.startsWith("/admin/")) {
    event.waitUntil(recordSecurityEvent(requestInfo(request.headers, path), "probe"));
    return NextResponse.next();
  }
  return adminAuth(request, event, path);
}

async function adminAuth(request: NextRequest, event: NextFetchEvent, path: string) {
  const expectedUser = process.env.ADMIN_USER;
  const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!expectedUser || !expectedPassword) {
    return new NextResponse("Admin auth is not configured", { status: 500 });
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Basic ")) return challenge();

  let user = "";
  let password = "";
  try {
    const decoded = atob(authHeader.slice(6));
    const separatorIndex = decoded.indexOf(":");
    user = decoded.slice(0, separatorIndex);
    password = decoded.slice(separatorIndex + 1);
  } catch {
    // Malformed header — treated as a wrong attempt below.
  }
  const userOk = safeEqual(user, expectedUser);
  const passwordOk = safeEqual(password, expectedPassword);

  const day = leagueDay();
  const seenToday = await hmacHex(expectedPassword, `admin-seen:${day}`);
  if (userOk && passwordOk && request.cookies.get(ADMIN_SEEN_COOKIE)?.value === `${day}.${seenToday}`) {
    return NextResponse.next(); // fast path: already signed in and logged today
  }

  // Always "/admin", not the requested path: wrong passwords sent to made-up
  // /admin/... URLs would otherwise each create a new log row.
  const info = requestInfo(request.headers, "/admin");
  // Checked before the password counts, so a blocked guesser can't land the right one.
  if (await isBlocked("admin", info.ip)) {
    event.waitUntil(recordSecurityEvent(info, "admin_blocked"));
    return new NextResponse(
      "Too many wrong sign-in attempts from this network. Try again in an hour.",
      { status: 429, headers: { "Retry-After": "3600" } }
    );
  }

  if (userOk && passwordOk) {
    event.waitUntil(
      Promise.all([
        recordSecurityEvent(info, "admin_access"),
        clearFailedAttempts({ scope: "admin", ip: info.ip }),
      ])
    );
    const response = NextResponse.next();
    response.cookies.set(ADMIN_SEEN_COOKIE, `${day}.${seenToday}`, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/admin",
      maxAge: 60 * 60 * 24,
    });
    return response;
  }

  event.waitUntil(
    (async () => {
      await recordSecurityEvent(info, userOk ? "admin_bad_password" : "admin_bad_username");
      await recordFailedAttempt("admin", info.ip, await attemptHash(`${user}:${password}`));
    })()
  );
  return challenge();
}

function challenge() {
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Admin"' },
  });
}
