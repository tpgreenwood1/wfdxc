/**
 * Competitor-number analytics for /stats. Pure — the DB read is lib/stats-query.ts.
 *
 * Rules, all applied before anything reaches here or enforced below:
 * - Only closed (finalised) races count. An open race is "not finalised" (shown, not
 *   counted); a cancelled race is left out entirely.
 * - Only runners with status 'finished' count — NC and DNF are excluded in the query.
 * - Counts only: no runner names or ids ever enter this module.
 *
 * Comparisons between two events (a school "dropping") are like-for-like: they only use
 * races closed at both events, so a half-finalised event doesn't read as a drop.
 */
import type { Gender, RaceStatus, YearGroup } from "./types";
import { GENDER_ORDER, YEAR_GROUP_ORDER } from "./raceLabels";

export type StatsEvent = { id: string; name: string; date: string };
export type StatsRace = {
  id: string;
  eventId: string;
  yearGroup: YearGroup;
  gender: Gender;
  status: RaceStatus;
};
/** key = school id, or "name:<school name>" for a school that has since been deleted. */
export type StatsSchool = { key: string; name: string };
/** Finishers from one school in one closed race. */
export type StatsCount = { raceId: string; schoolKey: string; count: number };

export type StatsInput = {
  /** The season's events, any order. */
  events: StatsEvent[];
  races: StatsRace[];
  schools: StatsSchool[];
  counts: StatsCount[];
};

export type RaceSpec = { yearGroup: YearGroup; gender: Gender };

/** Reception girls, Reception boys, Y1 girls … Y6 boys — the site's race order. */
export const RACE_SPECS: RaceSpec[] = (YEAR_GROUP_ORDER as YearGroup[]).flatMap((yearGroup) =>
  (GENDER_ORDER as Gender[]).map((gender) => ({ yearGroup, gender }))
);

/** A school is flagged as dropping when it loses at least this many runners… */
export const DROP_MIN_RUNNERS = 3;
/** …and at least this share of its runners, compared with the previous event. */
export const DROP_MIN_SHARE = 0.25;

export function isDropping(from: number, to: number): boolean {
  const lost = from - to;
  return lost >= DROP_MIN_RUNNERS && from > 0 && lost / from >= DROP_MIN_SHARE;
}

/** One cell: a closed race's count, or why there's no number. */
export type RaceCell =
  | { state: "closed"; count: number }
  | { state: "open" } // not finalised yet
  | { state: "cancelled" }
  | { state: "none" }; // race not set up at this event

export type EventOverview = StatsEvent & {
  /** Races at this event that weren't cancelled. */
  racesTotal: number;
  racesClosed: number;
  finishers: number;
  girls: number;
  boys: number;
  /** Schools with at least one finisher. */
  schools: number;
};

export type SchoolChange = {
  previousEventId: string;
  from: number;
  to: number;
  /** How many races were closed at both events, i.e. what the comparison is over. */
  comparedRaces: number;
  dropping: boolean;
};

const specKey = (s: RaceSpec) => `${s.yearGroup}-${s.gender}`;

/** Everything the views need, indexed once. */
export function buildStats(input: StatsInput) {
  const events = [...input.events].sort(
    (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)
  );

  // eventId -> specKey -> race
  const raceAt = new Map<string, Map<string, StatsRace>>();
  for (const race of input.races) {
    let m = raceAt.get(race.eventId);
    if (!m) raceAt.set(race.eventId, (m = new Map()));
    m.set(specKey(race), race);
  }

  // raceId -> schoolKey -> count (only closed races are trusted, even if a caller
  // passed counts for others)
  const closedIds = new Set(input.races.filter((r) => r.status === "closed").map((r) => r.id));
  const countIn = new Map<string, Map<string, number>>();
  for (const c of input.counts) {
    if (!closedIds.has(c.raceId)) continue;
    let m = countIn.get(c.raceId);
    if (!m) countIn.set(c.raceId, (m = new Map()));
    m.set(c.schoolKey, (m.get(c.schoolKey) ?? 0) + c.count);
  }

  const raceOf = (eventId: string, spec: RaceSpec) => raceAt.get(eventId)?.get(specKey(spec));

  /** One race's count — whole field, or one school's runners when schoolKey is given. */
  function cell(eventId: string, spec: RaceSpec, schoolKey?: string): RaceCell {
    const race = raceOf(eventId, spec);
    if (!race) return { state: "none" };
    if (race.status === "cancelled") return { state: "cancelled" };
    if (race.status !== "closed") return { state: "open" };
    const bySchool = countIn.get(race.id);
    if (!bySchool) return { state: "closed", count: 0 };
    if (schoolKey !== undefined) return { state: "closed", count: bySchool.get(schoolKey) ?? 0 };
    let total = 0;
    for (const n of bySchool.values()) total += n;
    return { state: "closed", count: total };
  }

  const countOf = (c: RaceCell) => (c.state === "closed" ? c.count : 0);

  /** Sum over the given races (default: every closed race at the event). */
  function total(eventId: string, schoolKey?: string, specs: RaceSpec[] = RACE_SPECS): number {
    let n = 0;
    for (const spec of specs) n += countOf(cell(eventId, spec, schoolKey));
    return n;
  }

  const closedSpecs = (eventId: string) =>
    RACE_SPECS.filter((spec) => raceOf(eventId, spec)?.status === "closed");

  const overview: EventOverview[] = events.map((event) => {
    const eventRaces = [...(raceAt.get(event.id)?.values() ?? [])];
    const schoolsWithRunners = new Set<string>();
    for (const race of eventRaces) {
      for (const [key, n] of countIn.get(race.id) ?? []) if (n > 0) schoolsWithRunners.add(key);
    }
    const girls = RACE_SPECS.filter((s) => s.gender === "girls");
    const boys = RACE_SPECS.filter((s) => s.gender === "boys");
    return {
      ...event,
      racesTotal: eventRaces.filter((r) => r.status !== "cancelled").length,
      racesClosed: eventRaces.filter((r) => r.status === "closed").length,
      finishers: total(event.id),
      girls: total(event.id, undefined, girls),
      boys: total(event.id, undefined, boys),
      schools: schoolsWithRunners.size,
    };
  });

  /** Events with at least one finalised race — the only ones the charts plot. */
  const withResults = overview.filter((e) => e.racesClosed > 0);

  function previousEventId(eventId: string): string | null {
    const i = withResults.findIndex((e) => e.id === eventId);
    return i > 0 ? withResults[i - 1].id : null;
  }

  /** Runners at eventId vs the previous event with results, over the races closed at
   * both — one school's, or everyone's when schoolKey is omitted. Null when there's no
   * earlier event or no race in common. */
  function change(eventId: string, schoolKey?: string): SchoolChange | null {
    const prev = previousEventId(eventId);
    if (!prev) return null;
    const prevClosed = new Set(closedSpecs(prev).map(specKey));
    const common = closedSpecs(eventId).filter((s) => prevClosed.has(specKey(s)));
    if (common.length === 0) return null;
    const from = total(prev, schoolKey, common);
    const to = total(eventId, schoolKey, common);
    return { previousEventId: prev, from, to, comparedRaces: common.length, dropping: isDropping(from, to) };
  }

  const schools = [...input.schools];
  const seasonTotalFor = (key: string) =>
    withResults.reduce((n, e) => n + total(e.id, key), 0);

  return { events, overview, withResults, cell, total, previousEventId, change, schools, seasonTotalFor };
}

export type Stats = ReturnType<typeof buildStats>;

export type SeasonTotals = {
  finishers: number;
  girls: number;
  boys: number;
  /** Events with at least one finalised race. */
  events: number;
  /** Mean finishers per event, over events where every race is finalised (a partly
   * finalised event would pull it down). Null when no event is complete yet. */
  averagePerEvent: number | null;
  /** Schools with a finisher at any event. */
  schools: number;
};

export function seasonTotals(stats: Stats): SeasonTotals {
  const complete = stats.withResults.filter((e) => e.racesClosed === e.racesTotal);
  const sum = (f: (e: EventOverview) => number) => stats.withResults.reduce((n, e) => n + f(e), 0);
  return {
    finishers: sum((e) => e.finishers),
    girls: sum((e) => e.girls),
    boys: sum((e) => e.boys),
    events: stats.withResults.length,
    averagePerEvent: complete.length
      ? complete.reduce((n, e) => n + e.finishers, 0) / complete.length
      : null,
    schools: stats.schools.filter((s) => stats.seasonTotalFor(s.key) > 0).length,
  };
}

export type PyramidRow = {
  yearGroup: YearGroup;
  /** Null = no finalised race to count. */
  girls: number | null;
  boys: number | null;
};

/** Girls and boys per year group. With an eventId: that event's counts. Without: the
 * season average per event, over the events where that race was finalised. */
export function pyramid(stats: Stats, eventId?: string): PyramidRow[] {
  const value = (spec: RaceSpec): number | null => {
    if (eventId) {
      const c = stats.cell(eventId, spec);
      return c.state === "closed" ? c.count : null;
    }
    const counts = stats.withResults
      .map((e) => stats.cell(e.id, spec))
      .flatMap((c) => (c.state === "closed" ? [c.count] : []));
    return counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : null;
  };
  return (YEAR_GROUP_ORDER as YearGroup[]).map((yearGroup) => ({
    yearGroup,
    girls: value({ yearGroup, gender: "girls" }),
    boys: value({ yearGroup, gender: "boys" }),
  }));
}

export type RaceTrendRow = RaceSpec & {
  /** One per event with results, in date order. */
  cells: RaceCell[];
};

/** Every race (Reception girls … Y6 boys) across the season's events. */
export function raceTrends(stats: Stats): RaceTrendRow[] {
  return RACE_SPECS.map((spec) => ({
    ...spec,
    cells: stats.withResults.map((e) => stats.cell(e.id, spec)),
  }));
}

export type SchoolTrendRow = StatsSchool & {
  /** Finishers per event with results, in date order. */
  perEvent: number[];
  seasonTotal: number;
  /** Latest event with results vs the one before. */
  change: SchoolChange | null;
};

export type SchoolEventRow = StatsSchool & {
  /** One per RACE_SPECS entry. */
  cells: RaceCell[];
  eventTotal: number;
  change: SchoolChange | null;
};

/** Dropping schools first (biggest loss first), then most runners, then name. */
function bySignal<T extends StatsSchool & { change: SchoolChange | null }>(
  key: (row: T) => number
) {
  return (a: T, b: T) => {
    const da = a.change?.dropping ? a.change.from - a.change.to : -1;
    const db = b.change?.dropping ? b.change.from - b.change.to : -1;
    return db - da || key(b) - key(a) || a.name.localeCompare(b.name);
  };
}

/** Schools that ran this season, with their numbers at each event. Schools with no
 * finishers all season are returned separately so the table stays about who's racing. */
export function schoolTrends(stats: Stats): { rows: SchoolTrendRow[]; noRunners: StatsSchool[] } {
  const latest = stats.withResults.at(-1);
  const rows: SchoolTrendRow[] = [];
  const noRunners: StatsSchool[] = [];
  for (const school of stats.schools) {
    const seasonTotal = stats.seasonTotalFor(school.key);
    if (seasonTotal === 0) {
      noRunners.push(school);
      continue;
    }
    rows.push({
      ...school,
      perEvent: stats.withResults.map((e) => stats.total(e.id, school.key)),
      seasonTotal,
      change: latest ? stats.change(latest.id, school.key) : null,
    });
  }
  rows.sort(bySignal((r) => r.seasonTotal));
  noRunners.sort((a, b) => a.name.localeCompare(b.name));
  return { rows, noRunners };
}

/** Each school's runners in every race at one event, plus the change since the previous
 * event. Includes schools that ran earlier in the season but sent nobody to this one —
 * those zeros are the reason to send a reminder. */
export function schoolsAtEvent(stats: Stats, eventId: string): SchoolEventRow[] {
  const rows: SchoolEventRow[] = [];
  for (const school of stats.schools) {
    if (stats.seasonTotalFor(school.key) === 0) continue;
    rows.push({
      ...school,
      cells: RACE_SPECS.map((spec) => stats.cell(eventId, spec, school.key)),
      eventTotal: stats.total(eventId, school.key),
      change: stats.change(eventId, school.key),
    });
  }
  return rows.sort(bySignal((r) => r.eventTotal));
}
