import { describe, expect, it } from "vitest";
import {
  buildStats,
  isDropping,
  pyramid,
  raceTrends,
  RACE_SPECS,
  schoolsAtEvent,
  schoolTrends,
  seasonTotals,
  type StatsCount,
  type StatsInput,
  type StatsRace,
} from "@/lib/stats";
import type { Gender, RaceStatus, YearGroup } from "@/lib/types";

const race = (
  eventId: string,
  yearGroup: YearGroup,
  gender: Gender,
  status: RaceStatus = "closed"
): StatsRace => ({ id: `${eventId}-${yearGroup}-${gender}`, eventId, yearGroup, gender, status });

const count = (eventId: string, yearGroup: YearGroup, gender: Gender, schoolKey: string, n: number): StatsCount => ({
  raceId: `${eventId}-${yearGroup}-${gender}`,
  schoolKey,
  count: n,
});

const SCHOOLS = [
  { key: "a", name: "Ashlands" },
  { key: "b", name: "Brook" },
  { key: "c", name: "Castle" },
];

function input(overrides: Partial<StatsInput> = {}): StatsInput {
  return {
    // Deliberately out of date order.
    events: [
      { id: "e2", name: "Event 2", date: "2026-10-10" },
      { id: "e1", name: "Event 1", date: "2026-09-20" },
    ],
    races: [
      race("e1", "y3", "girls"),
      race("e1", "y3", "boys"),
      race("e2", "y3", "girls"),
      race("e2", "y3", "boys"),
    ],
    schools: SCHOOLS,
    counts: [
      count("e1", "y3", "girls", "a", 6),
      count("e1", "y3", "boys", "a", 4),
      count("e1", "y3", "girls", "b", 2),
      count("e2", "y3", "girls", "a", 3),
      count("e2", "y3", "boys", "a", 3),
      count("e2", "y3", "girls", "b", 2),
    ],
    ...overrides,
  };
}

describe("isDropping", () => {
  it("needs both 3+ runners lost and a 25%+ fall", () => {
    expect(isDropping(10, 7)).toBe(true); // -3, -30%
    expect(isDropping(20, 17)).toBe(false); // -3, -15%
    expect(isDropping(2, 0)).toBe(false); // -100% but only 2 runners
    expect(isDropping(4, 1)).toBe(true);
    expect(isDropping(0, 0)).toBe(false);
    expect(isDropping(5, 9)).toBe(false);
  });
});

describe("buildStats", () => {
  it("orders events by date and totals each one", () => {
    const stats = buildStats(input());
    expect(stats.overview.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(stats.overview[0]).toMatchObject({ finishers: 12, girls: 8, boys: 4, schools: 2, racesClosed: 2, racesTotal: 2 });
    expect(stats.overview[1]).toMatchObject({ finishers: 8, girls: 5, boys: 3 });
  });

  it("counts nothing from races that aren't closed, and leaves cancelled races out", () => {
    const stats = buildStats(
      input({
        races: [race("e1", "y3", "girls", "open"), race("e1", "y3", "boys", "cancelled"), race("e2", "y3", "girls")],
      })
    );
    const e1 = stats.overview[0];
    expect(e1).toMatchObject({ finishers: 0, racesClosed: 0, racesTotal: 1 });
    expect(stats.cell("e1", { yearGroup: "y3", gender: "girls" })).toEqual({ state: "open" });
    expect(stats.cell("e1", { yearGroup: "y3", gender: "boys" })).toEqual({ state: "cancelled" });
    expect(stats.cell("e1", { yearGroup: "y4", gender: "boys" })).toEqual({ state: "none" });
    // e1 has no finalised race, so it isn't plotted.
    expect(stats.withResults.map((e) => e.id)).toEqual(["e2"]);
  });

  it("shows a closed race nobody from a school ran in as 0, not missing", () => {
    const stats = buildStats(input());
    expect(stats.cell("e1", { yearGroup: "y3", gender: "boys" }, "c")).toEqual({ state: "closed", count: 0 });
  });
});

describe("change", () => {
  it("compares with the previous event with results", () => {
    const stats = buildStats(input());
    expect(stats.change("e2", "a")).toEqual({
      previousEventId: "e1",
      from: 10,
      to: 6,
      comparedRaces: 2,
      dropping: true,
    });
    expect(stats.change("e1", "a")).toBeNull();
  });

  it("covers the whole field when no school is given", () => {
    expect(buildStats(input()).change("e2")).toMatchObject({ from: 12, to: 8, dropping: true });
  });

  it("only compares races finalised at both events", () => {
    // At e2 the Y3 boys race is still open: Ashlands' 4 boys at e1 mustn't look lost.
    const stats = buildStats(
      input({
        races: [
          race("e1", "y3", "girls"),
          race("e1", "y3", "boys"),
          race("e2", "y3", "girls"),
          race("e2", "y3", "boys", "open"),
        ],
        counts: [
          count("e1", "y3", "girls", "a", 6),
          count("e1", "y3", "boys", "a", 4),
          count("e2", "y3", "girls", "a", 6),
          count("e2", "y3", "boys", "a", 1),
        ],
      })
    );
    expect(stats.change("e2", "a")).toMatchObject({ from: 6, to: 6, comparedRaces: 1, dropping: false });
  });

  it("is null when the two events share no finalised race", () => {
    const stats = buildStats(
      input({ races: [race("e1", "y3", "girls"), race("e2", "y3", "boys")] })
    );
    expect(stats.change("e2", "a")).toBeNull();
  });
});

describe("seasonTotals", () => {
  it("averages only over fully finalised events", () => {
    const stats = buildStats(
      input({
        races: [...input().races, race("e2", "y4", "girls", "open")],
      })
    );
    const totals = seasonTotals(stats);
    expect(totals).toMatchObject({ finishers: 20, girls: 13, boys: 7, events: 2, schools: 2 });
    expect(totals.averagePerEvent).toBe(12); // e2 isn't complete
  });

  it("has no average before any event is complete", () => {
    const stats = buildStats(input({ races: [race("e1", "y3", "girls"), race("e1", "y3", "boys", "open")] }));
    expect(seasonTotals(stats).averagePerEvent).toBeNull();
  });
});

describe("pyramid", () => {
  it("gives one event's counts, null where no race was finalised", () => {
    const rows = pyramid(buildStats(input()), "e1");
    expect(rows).toHaveLength(7);
    expect(rows.find((r) => r.yearGroup === "y3")).toEqual({ yearGroup: "y3", girls: 8, boys: 4 });
    expect(rows.find((r) => r.yearGroup === "y4")).toEqual({ yearGroup: "y4", girls: null, boys: null });
  });

  it("averages across the season over the events where that race was finalised", () => {
    const stats = buildStats(
      input({
        races: [race("e1", "y3", "girls"), race("e1", "y3", "boys"), race("e2", "y3", "girls"), race("e2", "y3", "boys", "open")],
      })
    );
    expect(pyramid(stats).find((r) => r.yearGroup === "y3")).toEqual({ yearGroup: "y3", girls: 6.5, boys: 4 });
  });
});

describe("raceTrends", () => {
  it("has a row per race and a cell per event with results", () => {
    const rows = raceTrends(buildStats(input()));
    expect(rows).toHaveLength(RACE_SPECS.length);
    const y3girls = rows.find((r) => r.yearGroup === "y3" && r.gender === "girls")!;
    expect(y3girls.cells).toEqual([
      { state: "closed", count: 8 },
      { state: "closed", count: 5 },
    ]);
  });

  it("lists girls before boys within a year group", () => {
    expect(RACE_SPECS.slice(0, 2)).toEqual([
      { yearGroup: "reception", gender: "girls" },
      { yearGroup: "reception", gender: "boys" },
    ]);
  });
});

describe("schoolTrends", () => {
  it("puts dropping schools first and lists schools with no runners separately", () => {
    const { rows, noRunners } = schoolTrends(buildStats(input()));
    expect(rows.map((r) => r.name)).toEqual(["Ashlands", "Brook"]);
    expect(rows[0]).toMatchObject({ perEvent: [10, 6], seasonTotal: 16 });
    expect(rows[0].change?.dropping).toBe(true);
    expect(noRunners.map((s) => s.name)).toEqual(["Castle"]);
  });

  it("otherwise sorts by season total, then name", () => {
    const { rows } = schoolTrends(
      buildStats(
        input({
          counts: [count("e1", "y3", "girls", "a", 2), count("e1", "y3", "girls", "b", 5), count("e2", "y3", "girls", "c", 2)],
        })
      )
    );
    expect(rows.map((r) => r.name)).toEqual(["Brook", "Ashlands", "Castle"]);
  });
});

describe("schoolsAtEvent", () => {
  it("keeps a school that ran earlier but sent nobody to this event", () => {
    const stats = buildStats(
      input({ counts: [count("e1", "y3", "girls", "b", 5), count("e2", "y3", "girls", "a", 1)] })
    );
    const rows = schoolsAtEvent(stats, "e2");
    expect(rows.map((r) => r.name)).toEqual(["Brook", "Ashlands"]);
    expect(rows[0]).toMatchObject({ eventTotal: 0, change: { from: 5, to: 0, dropping: true } });
    expect(rows.find((r) => r.key === "c")).toBeUndefined();
    const y3girls = RACE_SPECS.findIndex((s) => s.yearGroup === "y3" && s.gender === "girls");
    expect(rows[1].cells[y3girls]).toEqual({ state: "closed", count: 1 });
  });
});
