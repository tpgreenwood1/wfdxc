import Link from "next/link";
import HelpButton from "@/app/components/HelpButton";
import { buildStats } from "@/lib/stats";
import { getStatsInput, getStatsSeasons } from "@/lib/stats-query";
import { formatEventDate, todayInLeague } from "@/lib/events";
import { shortDate } from "./charts";
import { EventView, SeasonView } from "./views";

/**
 * Competitor numbers by race and school — counts only, never a runner's name. Public
 * (no login) but deliberately not linked from any public page: it's reached from the
 * admin nav, and the site-wide noindex keeps it out of search engines.
 */
export const dynamic = "force-dynamic";
export const metadata = { title: "Stats · XC League" };

export default async function StatsPage({
  searchParams,
}: {
  searchParams: { season?: string; view?: string; event?: string };
}) {
  const { seasons, defaultSeasonId } = await getStatsSeasons();
  const season = seasons.find((s) => s.id === searchParams.season) ?? seasons.find((s) => s.id === defaultSeasonId);
  const view = searchParams.view === "event" ? "event" : "season";

  const stats = season ? buildStats(await getStatsInput(season.id)) : null;
  const event =
    stats?.withResults.find((e) => e.id === searchParams.event) ?? stats?.withResults.at(-1) ?? null;

  const asOf = formatEventDate(todayInLeague());
  const footnote = (extra?: string) =>
    [season?.name, extra, "Finalised races only", "Finishers only (NC and DNF not counted)", `As of ${asOf}`]
      .filter(Boolean)
      .join(" · ");

  const tabHref = (v: "season" | "event") =>
    `/stats?${new URLSearchParams({ ...(season ? { season: season.id } : {}), view: v, ...(v === "event" && event ? { event: event.id } : {}) })}`;
  const tab = (v: string) =>
    `inline-flex min-h-[44px] items-center rounded px-4 text-sm font-medium ${
      view === v ? "bg-gray-800 text-white" : "bg-gray-100 text-gray-700"
    }`;

  return (
    <main className="mx-auto max-w-4xl space-y-4 p-4 pb-12 sm:p-6">
      <div className="print:hidden">
        <Link href="/admin" className="inline-flex min-h-[36px] items-center text-sm text-blue-600 underline">
          ← Admin
        </Link>
      </div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Competitor numbers</h1>
          <p className="text-sm text-gray-600">How many children each race and each school brings.</p>
        </div>
        <HelpButton topics={["stats"]} />
      </div>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href={tabHref("season")} className={tab("season")}>
          Season
        </Link>
        <Link href={tabHref("event")} className={tab("event")}>
          Race day
        </Link>
        <form method="get" className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="view" value={view} />
          {seasons.length > 1 && (
            <select name="season" defaultValue={season?.id} className="min-h-[44px] rounded border px-2">
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {seasons.length === 1 && season && <input type="hidden" name="season" value={season.id} />}
          {view === "event" && stats && stats.withResults.length > 0 && (
            <select name="event" defaultValue={event?.id} className="min-h-[44px] rounded border px-2">
              {stats.withResults.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} · {shortDate(e.date)}
                </option>
              ))}
            </select>
          )}
          {(seasons.length > 1 || view === "event") && (
            <button type="submit" className="min-h-[44px] rounded bg-gray-800 px-3 text-white">
              Show
            </button>
          )}
        </form>
      </div>

      {!stats || !event ? (
        <p className="rounded-lg border p-4 text-gray-600">
          Nothing to show yet — numbers appear here once a race has been finalised.
        </p>
      ) : view === "season" ? (
        <SeasonView stats={stats} footnote={footnote} />
      ) : (
        <EventView stats={stats} event={event} footnote={footnote} />
      )}
    </main>
  );
}

