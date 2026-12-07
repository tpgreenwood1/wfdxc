import {
  DAILY_NEW_ROW_CAP,
  FAILURE_WINDOW_MINUTES,
  OVER_LIMIT,
  PROBE_RETENTION_DAYS,
  MAX_DISTINCT_FAILURES,
  SECURITY_EVENT_LABELS,
  SECURITY_LOG_RETENTION_DAYS,
} from "@/lib/securityRules";
import { REPORT_DAYS as DAYS, getSecurityReport } from "@/lib/securityReport";
import { unblockAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  const { blocked, totals, admin, schoolCodes, probePaths, probeIps, size } = await getSecurityReport();

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Security</h1>
        <p className="text-sm text-gray-600">
          The last {DAYS} days. Log entries are kept for {SECURITY_LOG_RETENTION_DAYS} days
          ({PROBE_RETENTION_DAYS} for probes) and are never included in backups. Page-view
          numbers are in Vercel → Analytics.
        </p>
        <p className="text-sm text-gray-600">
          Log size: {size.events.toLocaleString("en-GB")} entries,{" "}
          {(size.bytes / 1048576).toFixed(1)} MB. Today {size.today} of {DAILY_NEW_ROW_CAP} new
          entries used — after that, new IPs and paths are counted together as
          &ldquo;{OVER_LIMIT}&rdquo; so a flood of bot traffic can&apos;t fill the database.
        </p>
      </div>

      <Section title="Blocked right now">
        <p className="text-sm text-gray-600">
          A device is refused after {MAX_DISTINCT_FAILURES} different wrong codes or passwords
          within {FAILURE_WINDOW_MINUTES} minutes. Typing the same wrong code again doesn&apos;t
          count twice. The block lifts by itself an hour after the last try, when you give the
          school a new code (Schools tab), or when you tap <strong>Unblock</strong> here, which
          keeps the current code.
        </p>
        {blocked.length === 0 ? (
          <Empty>Nobody is blocked.</Empty>
        ) : (
          <Table head={["Who", "IP", "Different tries", "Last try", ""]}>
            {blocked.map((b) => (
              <tr key={`${b.scope}-${b.ip}-${b.schoolId}`} className="border-t">
                <td className="p-2">{b.scope === "admin" ? "Admin sign-in" : b.school ?? "(deleted school)"}</td>
                <td className="p-2 font-mono text-xs">{b.ip}</td>
                <td className="p-2">{b.tries}</td>
                <td className="p-2 whitespace-nowrap">{formatTime(b.lastAt)}</td>
                <td className="p-2">
                  <form action={unblockAction}>
                    <input type="hidden" name="scope" value={b.scope} />
                    <input type="hidden" name="ip" value={b.ip} />
                    <input type="hidden" name="schoolId" value={b.schoolId ?? ""} />
                    <button className="min-h-[40px] rounded bg-blue-600 px-3 text-white" type="submit">
                      Unblock
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="Totals">
        {totals.length === 0 ? (
          <Empty>Nothing logged yet.</Empty>
        ) : (
          <Table head={["What", "Times", "Different IPs"]}>
            {totals.map((t) => (
              <tr key={t.kind} className="border-t">
                <td className="p-2">{SECURITY_EVENT_LABELS[t.kind] ?? t.kind}</td>
                <td className="p-2">{t.total}</td>
                <td className="p-2">{t.ips}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="Admin sign-ins">
        <p className="text-sm text-gray-600">
          There&apos;s one shared admin login, so &ldquo;who&rdquo; means which network and
          browser. A successful sign-in is logged once per device per day.
        </p>
        {admin.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <Table head={["Day", "What", "IP", "Country", "Browser", "Times"]}>
            {admin.map((a, i) => (
              <tr key={i} className={`border-t ${a.kind === "admin_access" ? "" : "bg-red-50"}`}>
                <td className="p-2 whitespace-nowrap">{a.day}</td>
                <td className="p-2">{SECURITY_EVENT_LABELS[a.kind] ?? a.kind}</td>
                <td className="p-2 font-mono text-xs">{a.ip}</td>
                <td className="p-2">{a.country ?? "—"}</td>
                <UserAgent value={a.userAgent} />
                <td className="p-2">{a.count}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="School codes">
        {schoolCodes.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <Table head={["School", "Accepted", "Wrong", "Blocked", "Expired", "IPs with problems"]}>
            {schoolCodes.map((s) => (
              <tr key={s.school} className={`border-t ${s.blocked > 0 ? "bg-red-50" : ""}`}>
                <td className="p-2">{s.school}</td>
                <td className="p-2">{s.unlocked}</td>
                <td className="p-2">{s.wrong}</td>
                <td className="p-2">{s.blocked}</td>
                <td className="p-2">{s.expired}</td>
                <td className="p-2">{s.ips}</td>
              </tr>
            ))}
          </Table>
        )}
        <p className="text-xs text-gray-500">
          &ldquo;Expired&rdquo; is a device trying to save with a code that&apos;s since been
          changed. A lot of wrong codes for one school from many IPs could mean someone is
          guessing; a new code stops it.
        </p>
      </Section>

      <Section title="Probes and unknown links">
        <p className="text-sm text-gray-600">
          Requests for pages this site doesn&apos;t have, usually bots scanning for WordPress,
          config files and the like. They get a normal &ldquo;not found&rdquo; page.
        </p>
        {probePaths.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <Table head={["Path", "Times", "IPs"]}>
              {probePaths.map((p) => (
                <tr key={p.path} className="border-t">
                  <td className="max-w-[16rem] truncate p-2 font-mono text-xs" title={p.path}>{p.path}</td>
                  <td className="p-2">{p.total}</td>
                  <td className="p-2">{p.ips}</td>
                </tr>
              ))}
            </Table>
            <Table head={["IP", "Country", "Browser", "Times", "Paths"]}>
              {probeIps.map((p) => (
                <tr key={p.ip} className="border-t">
                  <td className="p-2 font-mono text-xs">{p.ip}</td>
                  <td className="p-2">{p.country ?? "—"}</td>
                  <UserAgent value={p.userAgent} />
                  <td className="p-2">{p.total}</td>
                  <td className="p-2">{p.paths}</td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">{children}</p>;
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="p-2 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function UserAgent({ value }: { value: string | null }) {
  return (
    <td className="max-w-[14rem] truncate p-2 text-xs text-gray-600" title={value ?? ""}>
      {value ?? "—"}
    </td>
  );
}

function formatTime(value: Date | string): string {
  return new Date(value).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
