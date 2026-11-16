export type YearGroup = "reception" | "y1" | "y2" | "y3" | "y4" | "y5" | "y6";
export type Gender = "boys" | "girls";
export type RaceStatus = "open" | "closed" | "cancelled";

export type ResultStatus = "finished" | "non_competitive" | "dnf";

export type ResultRow = {
  runnerId: string;
  runnerName: string;
  schoolId: string;
  schoolName: string;
  /** Finish ticket number; null for a DNF. */
  position: number | null;
  status: ResultStatus;
};

/** A result with its league place (null for non-competitive runners and DNFs). */
export type IndividualResult = ResultRow & { leaguePlace: number | null };

export type TeamResult = {
  schoolId: string;
  schoolName: string;
  scoringCount: number;
  scoreSum: number;
  rank: number;
};

export type StandingsRow = {
  runnerId: string;
  runnerName: string;
  racesCompleted: number;
  total: number;
};
