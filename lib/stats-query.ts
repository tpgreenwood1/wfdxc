import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, publishedIndividualResults, races, schools, seasons } from "@/db/schema";
import type { StatsCount, StatsInput, StatsSchool } from "./stats";

/**
 * The /stats page's data for one season. Reads only the published snapshot for counts
 * (closed races, finishers only) and returns numbers grouped by race and school — never
 * a runner's name or id, so nothing on the page can identify a child.
 *
 * Counts are grouped on the published school_id (who the runner ran for in that race),
 * never the runner's current school. A school deleted since keeps its published name.
 */
export async function getStatsInput(seasonId: string): Promise<StatsInput> {
  const db = getDb();
  const schoolKey = sql<string>`coalesce(${publishedIndividualResults.schoolId}::text, 'name:' || ${publishedIndividualResults.schoolName})`;

  const [eventRows, raceRows, countRows, schoolRows] = await Promise.all([
    db
      .select({ id: events.id, name: events.name, date: events.date })
      .from(events)
      .where(eq(events.seasonId, seasonId)),
    db
      .select({
        id: races.id,
        eventId: races.eventId,
        yearGroup: races.yearGroup,
        gender: races.gender,
        status: races.status,
      })
      .from(races)
      .innerJoin(events, eq(races.eventId, events.id))
      .where(eq(events.seasonId, seasonId)),
    db
      .select({
        raceId: publishedIndividualResults.raceId,
        schoolKey,
        schoolName: sql<string>`max(${publishedIndividualResults.schoolName})`,
        count: sql<number>`count(*)::int`,
      })
      .from(publishedIndividualResults)
      .innerJoin(races, eq(publishedIndividualResults.raceId, races.id))
      .where(
        and(
          eq(publishedIndividualResults.seasonId, seasonId),
          eq(races.status, "closed"),
          eq(publishedIndividualResults.status, "finished")
        )
      )
      .groupBy(publishedIndividualResults.raceId, schoolKey),
    db.select({ id: schools.id, name: schools.name }).from(schools),
  ]);

  // Every current school (so one that sent nobody shows as 0), plus any deleted school
  // that still has published results this season.
  const schoolList: StatsSchool[] = schoolRows.map((s) => ({ key: s.id, name: s.name }));
  const known = new Set(schoolList.map((s) => s.key));
  for (const row of countRows) {
    if (!known.has(row.schoolKey)) {
      known.add(row.schoolKey);
      schoolList.push({ key: row.schoolKey, name: row.schoolName });
    }
  }

  const counts: StatsCount[] = countRows.map((r) => ({
    raceId: r.raceId,
    schoolKey: r.schoolKey,
    count: r.count,
  }));

  return { events: eventRows, races: raceRows, schools: schoolList, counts };
}

/** Seasons for the picker, plus the one to show by default: the season of the most
 * recent event with a finalised race, else the most recent event, else any season. */
export async function getStatsSeasons(): Promise<{
  seasons: { id: string; name: string }[];
  defaultSeasonId: string | null;
}> {
  const db = getDb();
  const [seasonRows, [latestClosed], [latestAny]] = await Promise.all([
    db.select({ id: seasons.id, name: seasons.name }).from(seasons),
    db
      .select({ seasonId: events.seasonId })
      .from(events)
      .innerJoin(races, eq(races.eventId, events.id))
      .where(eq(races.status, "closed"))
      .orderBy(desc(events.date))
      .limit(1),
    db.select({ seasonId: events.seasonId }).from(events).orderBy(desc(events.date)).limit(1),
  ]);
  return {
    seasons: seasonRows,
    defaultSeasonId: latestClosed?.seasonId ?? latestAny?.seasonId ?? seasonRows[0]?.id ?? null,
  };
}
