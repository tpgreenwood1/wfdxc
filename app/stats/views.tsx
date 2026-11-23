/** The two /stats views. Pure rendering of a built Stats — no data access here. */
import { raceLabel } from "@/lib/raceLabels";
import {
  pyramid,
  RACE_SPECS,
  raceTrends,
  schoolsAtEvent,
  schoolTrends,
  seasonTotals,
  type EventOverview,
  type Stats,
} from "@/lib/stats";
import { formatEventDate } from "@/lib/events";
import {
  Card,
  ChangeCell,
  GenderColumns,
  HeatCell,
  HeatLegend,
  HeatNumber,
  Pyramid,
  shortDate,
  Sparkline,
  StatTiles,
} from "./charts";

const fmt = (n: number, decimals = 0) => n.toLocaleString("en-GB", { maximumFractionDigits: decimals });

const YEAR_HEADERS = ["Rec", "Y1", "Y2", "Y3", "Y4", "Y5", "Y6"];

const partialNote = (e: EventOverview) =>
  e.racesClosed < e.racesTotal ? `${e.racesClosed} of ${e.racesTotal} races finalised` : null;

export function SeasonView({ stats, footnote }: { stats: Stats; footnote: (extra?: string) => string }) {
  const totals = seasonTotals(stats);
  const events = stats.withResults;
  const partial = events.filter(partialNote);
  const partialLine = partial.length
    ? `Not every race is finalised at ${partial.map((e) => `${e.name} (${partialNote(e)})`).join(", ")}, so its numbers will still go up.`
    : undefined;
  const trends = raceTrends(stats);
  const raceMax = Math.max(1, ...trends.flatMap((r) => r.cells.map((c) => (c.state === "closed" ? c.count : 0))));
  const { rows: schools, noRunners } = schoolTrends(stats);
  const schoolMax = Math.max(1, ...schools.flatMap((s) => s.perEvent));
  const latest = events.at(-1)!;
  const previous = events.find((e) => e.id === stats.previousEventId(latest.id));
  const dropping = schools.filter((s) => s.change?.dropping).length;
  const eventHeader = (e: EventOverview) => (
    <th key={e.id} className="px-1 pb-1 text-center text-xs font-medium text-gray-600" title={`${e.name}, ${formatEventDate(e.date)}${partialNote(e) ? ` — ${partialNote(e)}` : ""}`}>
      {shortDate(e.date)}
      {partialNote(e) && "*"}
    </th>
  );

  return (
    <>
      <StatTiles
        tiles={[
          { label: "Finishers this season", value: fmt(totals.finishers), sub: `${fmt(totals.girls)} girls · ${fmt(totals.boys)} boys` },
          { label: "Events", value: fmt(totals.events), sub: partial.length ? `${partial.length} still being finalised` : "All races finalised" },
          {
            label: "Average per event",
            value: totals.averagePerEvent === null ? "–" : fmt(totals.averagePerEvent),
            sub: "Fully finalised events",
          },
          { label: "Schools taking part", value: fmt(totals.schools) },
        ]}
      />

      <Card title="Runners at each event" subtitle={partialLine} footnote={footnote()}>
        <GenderColumns
          groups={events.map((e) => ({
            key: e.id,
            label: shortDate(e.date),
            sub: partialNote(e) ? `${e.racesClosed}/${e.racesTotal} races` : `${fmt(e.finishers)} total`,
            girls: e.girls,
            boys: e.boys,
          }))}
        />
      </Card>

      <Card
        title="Runners per school"
        subtitle={
          previous
            ? `Change compares ${latest.name} with ${previous.name}, over the races finalised at both.${dropping ? ` ${dropping} school${dropping === 1 ? "" : "s"} dropped (down 3+ runners and 25%+), listed first.` : ""}`
            : "Change appears once there are two events."
        }
        footnote={footnote(partial.length ? "* not every race finalised" : undefined)}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="pb-1 pr-2 text-left text-xs font-medium text-gray-600">School</th>
                {events.map(eventHeader)}
                <th className="px-2 pb-1 text-left text-xs font-medium text-gray-600">Trend</th>
                <th className="px-2 pb-1 text-right text-xs font-medium text-gray-600">Change</th>
              </tr>
            </thead>
            <tbody>
              {schools.map((s) => (
                <tr key={s.key} className="border-t border-gray-100">
                  <th scope="row" className="py-0.5 pr-2 text-left text-sm font-normal">
                    {s.name}
                  </th>
                  {s.perEvent.map((n, i) => (
                    <HeatNumber key={events[i].id} value={n} max={schoolMax} label={`${s.name}, ${events[i].name}`} />
                  ))}
                  <td className="px-2">
                    <Sparkline values={s.perEvent} label={s.name} />
                  </td>
                  <ChangeCell change={s.change} previousLabel={previous?.name} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {noRunners.length > 0 && (
          <p className="mt-3 text-sm text-gray-600">
            No runners yet this season: {noRunners.map((s) => s.name).join(", ")}.
          </p>
        )}
      </Card>

      <Card
        title="Runners in each race"
        subtitle="Every race across the season — darker means more runners."
        footnote={footnote(partial.length ? "* not every race finalised" : undefined)}
      >
        <HeatLegend />
        <div className="mt-3 overflow-x-auto">
          <table className="border-collapse">
            <thead>
              <tr>
                <th className="pb-1 pr-3 text-left text-xs font-medium text-gray-600">Race</th>
                {events.map(eventHeader)}
              </tr>
            </thead>
            <tbody>
              {trends.map((r) => (
                <tr key={`${r.yearGroup}-${r.gender}`} className={r.gender === "girls" ? "border-t border-gray-100" : ""}>
                  <th scope="row" className="whitespace-nowrap py-0.5 pr-3 text-left text-sm font-normal">
                    {raceLabel(r)}
                  </th>
                  {r.cells.map((c, i) => (
                    <HeatCell key={events[i].id} cell={c} max={raceMax} label={`${raceLabel(r)}, ${events[i].name}`} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Girls and boys by year group"
        subtitle="Average runners per event, over the events where that race was finalised."
        footnote={footnote()}
      >
        <Pyramid rows={pyramid(stats)} decimals={1} />
      </Card>
    </>
  );
}

export function EventView({
  stats,
  event,
  footnote,
}: {
  stats: Stats;
  event: EventOverview;
  footnote: (extra?: string) => string;
}) {
  const eventLine = `${event.name}, ${formatEventDate(event.date)}`;
  const partial = partialNote(event);
  const overall = stats.change(event.id);
  const previous = stats.withResults.find((e) => e.id === overall?.previousEventId);
  const schools = schoolsAtEvent(stats, event.id);
  const cellMax = Math.max(1, ...schools.flatMap((s) => s.cells.map((c) => (c.state === "closed" ? c.count : 0))));
  const dropping = schools.filter((s) => s.change?.dropping).length;
  const overallText = overall
    ? `${overall.to - overall.from >= 0 ? "+" : "−"}${fmt(Math.abs(overall.to - overall.from))}`
    : "–";

  return (
    <>
      <StatTiles
        tiles={[
          { label: "Finishers", value: fmt(event.finishers), sub: `${fmt(event.girls)} girls · ${fmt(event.boys)} boys` },
          { label: "Schools with runners", value: fmt(event.schools) },
          { label: "Races finalised", value: `${event.racesClosed} of ${event.racesTotal}` },
          {
            label: "Change since last event",
            value: overallText,
            sub: overall && previous ? `${fmt(overall.from)} → ${fmt(overall.to)} vs ${previous.name}` : "No earlier event",
          },
        ]}
      />

      <Card
        title="Girls and boys by year group"
        subtitle={partial ? `${eventLine}. ${partial} — races not yet finalised show no bar.` : eventLine}
        footnote={footnote(event.name)}
      >
        <Pyramid rows={pyramid(stats, event.id)} />
      </Card>

      <Card
        title="Runners from each school"
        subtitle={`${eventLine}. ${
          previous
            ? `Change compares with ${previous.name}, over the races finalised at both.${dropping ? ` ${dropping} school${dropping === 1 ? "" : "s"} dropped (down 3+ runners and 25%+), listed first.` : ""}`
            : "Change appears from the second event."
        }`}
        footnote={footnote(event.name)}
      >
        <HeatLegend />
        <div className="mt-3 overflow-x-auto">
          <table className="border-collapse">
            <thead>
              <tr>
                <th />
                {YEAR_HEADERS.map((y) => (
                  <th key={y} colSpan={2} className="px-1 text-center text-xs font-medium text-gray-600">
                    {y}
                  </th>
                ))}
                <th />
                <th />
              </tr>
              <tr>
                <th className="pb-1 pr-2 text-left text-xs font-medium text-gray-600">School</th>
                {RACE_SPECS.map((s) => (
                  <th key={`${s.yearGroup}-${s.gender}`} className="pb-1 text-center text-xs font-normal text-gray-500" title={raceLabel(s)}>
                    {s.gender === "girls" ? "G" : "B"}
                  </th>
                ))}
                <th className="px-2 pb-1 text-right text-xs font-medium text-gray-600">Total</th>
                <th className="px-2 pb-1 text-right text-xs font-medium text-gray-600">Change</th>
              </tr>
            </thead>
            <tbody>
              {schools.map((s) => (
                <tr key={s.key} className="border-t border-gray-100">
                  <th scope="row" className="whitespace-nowrap py-0.5 pr-2 text-left text-sm font-normal">
                    {s.name}
                  </th>
                  {s.cells.map((c, i) => (
                    <HeatCell key={i} cell={c} max={cellMax} label={`${s.name}, ${raceLabel(RACE_SPECS[i])}`} />
                  ))}
                  <td className="px-2 text-right text-sm font-semibold tabular-nums">{fmt(s.eventTotal)}</td>
                  <ChangeCell change={s.change} previousLabel={previous?.name} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
