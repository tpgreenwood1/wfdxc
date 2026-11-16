import { describe, it, expect } from "vitest";
import {
  describeEntry,
  leaguePlaces,
  placeLabeller,
  statusFootnote,
} from "@/lib/leaguePlaces";
import type { ResultStatus } from "@/lib/types";

const r = (position: number | null, status: ResultStatus = "finished") => ({ position, status });
const places = (rows: ReturnType<typeof r>[]) => leaguePlaces(rows).map((x) => x.leaguePlace);

describe("leaguePlaces", () => {
  it("is the ticket number when nobody is non-competitive", () => {
    expect(places([r(1), r(2), r(3)])).toEqual([1, 2, 3]);
  });

  it("moves everyone behind a non-competitive runner up one", () => {
    expect(places([r(1), r(2), r(3, "non_competitive"), r(4), r(5)])).toEqual([1, 2, null, 3, 4]);
  });

  it("counts every non-competitive runner ahead", () => {
    expect(places([r(1, "non_competitive"), r(2), r(3, "non_competitive"), r(4)])).toEqual([
      null,
      1,
      null,
      2,
    ]);
  });

  it("keeps an accepted tie shared", () => {
    expect(places([r(1, "non_competitive"), r(2), r(2), r(4)])).toEqual([null, 1, 1, 3]);
  });

  it("keeps an accepted gap (non-league runner) skipped", () => {
    // Nobody on ticket 3: the runner on 4 stays one behind it.
    expect(places([r(1), r(2, "non_competitive"), r(4)])).toEqual([1, null, 3]);
  });

  it("gives DNFs no place and doesn't let them move anyone", () => {
    expect(places([r(1), r(null, "dnf"), r(2)])).toEqual([1, null, 2]);
  });

  it("an NC runner sharing a ticket doesn't move the runner beside them", () => {
    expect(places([r(2, "non_competitive"), r(2), r(3)])).toEqual([null, 2, 2]);
  });
});

describe("placeLabeller", () => {
  it("marks shared places, NC and DNF", () => {
    const rows = [
      { place: 1, status: "finished" as const },
      { place: 1, status: "finished" as const },
      { place: null, status: "non_competitive" as const },
      { place: 3, status: "finished" as const },
      { place: null, status: "dnf" as const },
    ];
    const label = placeLabeller(rows);
    expect(rows.map((x) => label(x.place, x.status))).toEqual(["=1", "=1", "NC", "3", "DNF"]);
  });
});

describe("statusFootnote / describeEntry", () => {
  it("only explains what's present", () => {
    expect(statusFootnote(["finished"])).toBeNull();
    expect(statusFootnote(["finished", "dnf"])).toBe("DNF = did not finish.");
    expect(statusFootnote(["non_competitive"])).toMatch(/^NC = non-competitive/);
  });

  it("describes an entry for messages", () => {
    expect(describeEntry(5, "finished")).toBe("5th");
    expect(describeEntry(12, "non_competitive")).toBe("12th (non-competitive)");
    expect(describeEntry(null, "dnf")).toBe("DNF");
  });
});
