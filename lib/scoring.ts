import { compareFinishOrder, leaguePlaces } from "./leaguePlaces";
import type { IndividualResult, ResultRow, TeamResult } from "./types";

const MAX_SCORERS = 4;

/** The full individual result: everyone in finish order (DNFs last), each with their
 * league place — non-competitive runners ahead push the runners behind them up. */
export function computeIndividualResults(rows: ResultRow[]): IndividualResult[] {
  return leaguePlaces([...rows].sort(compareFinishOrder));
}

/**
 * Team scoring, per race per school. Ranked by scoringCount DESC (a team of 4 always
 * beats a team of 3, regardless of scoreSum), then scoreSum ASC as a tiebreaker only
 * within equal scoringCount. Minimum 1 finisher to field a scoring team. Scores use
 * league places; non-competitive runners and DNFs don't score.
 */
export function computeTeamResults(rows: ResultRow[]): TeamResult[] {
  const bySchool = new Map<string, { schoolName: string; place: number }[]>();
  for (const row of leaguePlaces(rows)) {
    if (row.leaguePlace === null) continue;
    const list = bySchool.get(row.schoolId) ?? [];
    list.push({ schoolName: row.schoolName, place: row.leaguePlace });
    bySchool.set(row.schoolId, list);
  }

  const unranked: Omit<TeamResult, "rank">[] = [];
  for (const [schoolId, schoolRows] of bySchool) {
    if (schoolRows.length === 0) continue;
    const sorted = [...schoolRows].sort((a, b) => a.place - b.place);
    const scorers = sorted.slice(0, MAX_SCORERS);
    unranked.push({
      schoolId,
      schoolName: sorted[0].schoolName,
      scoringCount: scorers.length,
      scoreSum: scorers.reduce((sum, r) => sum + r.place, 0),
    });
  }

  unranked.sort((a, b) => {
    if (a.scoringCount !== b.scoringCount) return b.scoringCount - a.scoringCount;
    return a.scoreSum - b.scoreSum;
  });

  const ranked: TeamResult[] = [];
  let currentRank = 0;
  let seen = 0;
  let prev: { scoringCount: number; scoreSum: number } | null = null;
  for (const team of unranked) {
    seen += 1;
    if (
      !prev ||
      prev.scoringCount !== team.scoringCount ||
      prev.scoreSum !== team.scoreSum
    ) {
      currentRank = seen;
    }
    prev = { scoringCount: team.scoringCount, scoreSum: team.scoreSum };
    ranked.push({ ...team, rank: currentRank });
  }

  return ranked;
}
