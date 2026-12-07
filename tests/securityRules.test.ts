import { describe, expect, it } from "vitest";
import {
  DAILY_NEW_ROW_CAP,
  MAX_ATTEMPT_ROWS,
  PROBE_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_DAYS,
  cleanPath,
  clientIp,
  leagueDay,
  redactAnalyticsUrl,
  safeEqual,
  truncate,
} from "@/lib/securityRules";
import { attemptHash, hmacHex } from "@/lib/securityLog";
import { EXCLUDED_TABLES, listSchema } from "@/scripts/backup-db";

const headers = (h: Record<string, string>) => ({ get: (name: string) => h[name] ?? null });

describe("clientIp", () => {
  it("prefers x-real-ip", () => {
    expect(clientIp(headers({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" }))).toBe("1.2.3.4");
  });
  it("falls back to the first x-forwarded-for entry", () => {
    expect(clientIp(headers({ "x-forwarded-for": " 5.6.7.8, 10.0.0.1" }))).toBe("5.6.7.8");
  });
  it("says unknown when neither is there", () => {
    expect(clientIp(headers({}))).toBe("unknown");
  });
});

describe("cleanPath", () => {
  it("never keeps the query string (the teacher link carries ?code=)", () => {
    expect(cleanPath("/school/st-marys/join?code=K7P4QX")).toBe("/school/st-marys/join");
    expect(cleanPath("/wp-login.php#x")).toBe("/wp-login.php");
  });
  it("caps very long paths", () => {
    const long = "/" + "a".repeat(500);
    expect(cleanPath(long).length).toBe(201);
  });
});

describe("truncate", () => {
  it("leaves short values and nulls alone", () => {
    expect(truncate("Mozilla", 10)).toBe("Mozilla");
    expect(truncate(null, 10)).toBeNull();
    expect(truncate("", 10)).toBeNull();
  });
  it("cuts long values", () => {
    expect(truncate("abcdefghij", 4)).toBe("abcd…");
  });
});

describe("redactAnalyticsUrl", () => {
  it("drops the query string", () => {
    expect(redactAnalyticsUrl("https://x.test/school/st-marys/join?code=K7P4QX")).toBe(
      "https://x.test/school/st-marys/join"
    );
  });
  it("hides per-race and hub tokens", () => {
    expect(redactAnalyticsUrl("https://x.test/submit/0b5c9b2e-1111-4222-8333-444455556666")).toBe(
      "https://x.test/submit/[token]"
    );
    expect(redactAnalyticsUrl("https://x.test/hub/abc123")).toBe("https://x.test/hub/[token]");
  });
  it("doesn't count admin pages", () => {
    expect(redactAnalyticsUrl("https://x.test/admin")).toBeNull();
    expect(redactAnalyticsUrl("https://x.test/admin/races/1")).toBeNull();
  });
  it("keeps public pages as they are", () => {
    expect(redactAnalyticsUrl("https://x.test/results/abc")).toBe("https://x.test/results/abc");
    expect(redactAnalyticsUrl("https://x.test/administrators")).toBe("https://x.test/administrators");
  });
  it("drops anything unparseable", () => {
    expect(redactAnalyticsUrl("not a url")).toBeNull();
  });
});

describe("safeEqual", () => {
  it("compares strings", () => {
    expect(safeEqual("secret", "secret")).toBe(true);
    expect(safeEqual("secret", "secreT")).toBe(false);
    expect(safeEqual("secret", "secret!")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});

describe("leagueDay", () => {
  it("uses UK time, not UTC", () => {
    // 23:30 UTC on 30 June is 00:30 BST on 1 July.
    expect(leagueDay(new Date("2026-06-30T23:30:00Z"))).toBe("2026-07-01");
    expect(leagueDay(new Date("2026-12-07T23:30:00Z"))).toBe("2026-12-07");
  });
});

describe("attempt fingerprints", () => {
  it("are stable, so retyping the same wrong code counts once", async () => {
    expect(await attemptHash("school:ABC123")).toBe(await attemptHash("school:ABC123"));
  });
  it("tell different attempts apart and don't contain the attempt", async () => {
    const a = await attemptHash("school:ABC123");
    expect(a).not.toBe(await attemptHash("school:ABC124"));
    expect(a).not.toContain("ABC123");
    expect(a).toHaveLength(24);
  });
  it("hmacHex matches a known SHA-256 HMAC", async () => {
    expect(await hmacHex("key", "The quick brown fox jumps over the lazy dog")).toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
    );
  });
});

describe("backups", () => {
  it("leave out the tables that hold IP addresses", async () => {
    const client = {
      query: async () => ({
        rows: [
          { table_name: "schools", column_name: "id", udt_name: "uuid" },
          { table_name: "security_events", column_name: "ip", udt_name: "text" },
          { table_name: "access_attempts", column_name: "ip", udt_name: "text" },
          { table_name: "school_activity", column_name: "school_id", udt_name: "uuid" },
        ],
      }),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const schema = await listSchema(client as any);
    expect(Object.keys(schema)).toEqual(["schools"]);
    expect([...EXCLUDED_TABLES].sort()).toEqual(["access_attempts", "school_activity", "security_events"]);
  });
});

describe("storage guard", () => {
  // Measured on Neon: ~450 bytes per security_events row including indexes.
  const BYTES_PER_ROW = 450;
  const MB = 1024 * 1024;

  it("keeps the worst-case log size within the storage budget (~25 MB)", () => {
    const worstCase =
      DAILY_NEW_ROW_CAP * SECURITY_LOG_RETENTION_DAYS * BYTES_PER_ROW + MAX_ATTEMPT_ROWS * BYTES_PER_ROW;
    expect(worstCase / MB).toBeLessThan(25);
  });

  it("drops probes sooner than sign-in events", () => {
    expect(PROBE_RETENTION_DAYS).toBeLessThan(SECURITY_LOG_RETENTION_DAYS);
  });
});
