// Pure — imported by client components (the admin race table), so keep DB imports out.
//
// A non-competitive runner crosses the line and is handed a finish ticket like anyone
// else, but isn't placed: everyone behind them moves up one league place. Results keep
// the ticket number (so they match the paper and the teachers' sheets), and the league
// place is worked out from it here, at publish and for the admin's "Place" column.

import type { ResultStatus } from "./types";

type Entry = { position: number | null; status: ResultStatus };

export const RESULT_STATUS_LABEL: Record<ResultStatus, string> = {
  finished: "Finished",
  non_competitive: "Non-competitive",
  dnf: "Did not finish",
};

/** "NC" / "DNF" in a place column; null for a placed finisher. */
export function statusBadge(status: ResultStatus): string | null {
  if (status === "non_competitive") return "NC";
  if (status === "dnf") return "DNF";
  return null;
}

/**
 * League place for every row, same order as given: the ticket number less the number
 * of non-competitive runners strictly ahead. That keeps accepted ties shared (both
 * runners on ticket 5 get the same place) and accepted gaps skipped, exactly as before.
 * Null for non-competitive runners and DNFs.
 */
export function leaguePlaces<R extends Entry>(rows: R[]): (R & { leaguePlace: number | null })[] {
  const ncTickets = rows
    .filter((r) => r.status === "non_competitive" && r.position !== null)
    .map((r) => r.position as number);
  return rows.map((r) => {
    if (r.status !== "finished" || r.position === null) return { ...r, leaguePlace: null };
    const ahead = ncTickets.filter((t) => t < r.position!).length;
    return { ...r, leaguePlace: r.position - ahead };
  });
}

/** How an entry reads in a message: "5th", "5th (non-competitive)", "DNF". */
export function describeEntry(position: number | null, status: ResultStatus): string {
  if (status === "dnf" || position === null) return "DNF";
  const place = ordinalPlace(position);
  return status === "non_competitive" ? `${place} (non-competitive)` : place;
}

function ordinalPlace(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** Finish order: by ticket number, DNFs last; ties and DNFs by name. */
export function compareFinishOrder(
  a: { position: number | null; runnerName: string },
  b: { position: number | null; runnerName: string }
): number {
  if (a.position !== b.position) {
    if (a.position === null) return 1;
    if (b.position === null) return -1;
    return a.position - b.position;
  }
  return a.runnerName.localeCompare(b.runnerName);
}

/** Place-column text for one race's results: "=5" for a shared league place, "5",
 * "NC" or "DNF". Built from the whole race so it knows which places are shared. */
export function placeLabeller(
  rows: { place: number | null; status: ResultStatus }[]
): (place: number | null, status: ResultStatus) => string {
  const counts = new Map<number, number>();
  for (const r of rows) {
    if (r.status === "finished" && r.place !== null) {
      counts.set(r.place, (counts.get(r.place) ?? 0) + 1);
    }
  }
  return (place, status) => {
    const badge = statusBadge(status);
    if (badge || place === null) return badge ?? "";
    return (counts.get(place) ?? 0) > 1 ? `=${place}` : String(place);
  };
}

/** Footnote for a results table, or null when nobody was NC / DNF. */
export function statusFootnote(statuses: ResultStatus[]): string | null {
  const parts: string[] = [];
  if (statuses.includes("non_competitive")) {
    parts.push(
      "NC = non-competitive: ran but wasn't placed or scored, so runners who finished behind them move up a place"
    );
  }
  if (statuses.includes("dnf")) parts.push("DNF = did not finish");
  return parts.length > 0 ? `${parts.join(". ")}.` : null;
}
