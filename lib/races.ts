import { and, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  publishedIndividualResults,
  publishedTeamResults,
  racePositionAcks,
  races,
  results,
} from "@/db/schema";
import { publishRace } from "./publish";
import type { PositionAck } from "./raceIssues";
import { applySteps, type PositionStep } from "./positionOps";
import type { RaceStatus, ResultStatus } from "./types";

// Pure label/sort helpers live in raceLabels.ts so client components can use them
// without pulling in the database client.
export { YEAR_GROUP_ORDER, raceLabel, sortRaces } from "./raceLabels";

/**
 * Flipping to 'closed' triggers the one-time publish step. Flipping back to 'open'
 * (e.g. to accept a late correction) is a normal admin action, not a distinct
 * lifecycle state — the published snapshot is left as-is (still public, still in
 * standings) until closed again. Cancelling removes the snapshot, so a cancelled race
 * never shows publicly or counts towards standings even if it had been finalised.
 */
export async function setRaceStatus(
  raceId: string,
  status: RaceStatus
): Promise<void> {
  const db = getDb();
  const [race] = await db.select({ prunedAt: races.prunedAt }).from(races).where(eq(races.id, raceId));
  if (race?.prunedAt) {
    throw new Error("This race's results are archived under the data-retention policy and can't be changed.");
  }
  if (status === "cancelled") {
    await db.transaction(async (tx) => {
      await tx
        .update(races)
        .set({ status, publishedAt: null, publishedResultCount: null })
        .where(eq(races.id, raceId));
      await tx
        .delete(publishedIndividualResults)
        .where(eq(publishedIndividualResults.raceId, raceId));
      await tx.delete(publishedTeamResults).where(eq(publishedTeamResults.raceId, raceId));
    });
    return;
  }

  await db.update(races).set({ status }).where(eq(races.id, raceId));
  if (status === "closed") {
    await publishRace(raceId);
  }
}

/** Position edits here are for finishers only — a DNF has no place, so changing one
 * goes through `setResultStatus` (the database's check constraint enforces this too). */
export async function updateResultInline(
  resultId: string,
  updates: { position?: number; runnerId?: string; schoolId?: string }
): Promise<void> {
  const db = getDb();
  await db
    .update(results)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(results.id, resultId));
}

/**
 * Admin: changes how a runner's race ended. Finished ↔ non-competitive keeps their
 * ticket number; marking a DNF clears it; bringing a DNF back needs a place. Scoped
 * to the race so a stale id from another race's page can't touch it.
 */
export async function setResultStatus(
  raceId: string,
  resultId: string,
  status: ResultStatus,
  position: number | null
): Promise<{ error?: string }> {
  const db = getDb();
  const [row] = await db
    .select({ position: results.position })
    .from(results)
    .where(and(eq(results.id, resultId), eq(results.raceId, raceId)));
  if (!row) return { error: "That result no longer exists — refresh the page." };

  const nextPosition = status === "dnf" ? null : (row.position ?? position);
  if (status !== "dnf" && nextPosition === null) {
    return { error: "Give them a finishing place first." };
  }
  await db
    .update(results)
    .set({ status, position: nextPosition, updatedAt: new Date() })
    .where(and(eq(results.id, resultId), eq(results.raceId, raceId)));
  return {};
}

/**
 * Applies a drag/drop move (see positionOps.ts) atomically: the race's results are
 * locked so a teacher saving at the same moment can't interleave with a shift, and
 * the same pure function the admin table used optimistically decides the outcome.
 */
export async function applyPositionSteps(
  raceId: string,
  steps: PositionStep[]
): Promise<{ error?: string }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    // DNFs have no place, so moves never touch them.
    const rows = (
      await tx
        .select({ id: results.id, position: results.position })
        .from(results)
        .where(and(eq(results.raceId, raceId), isNotNull(results.position)))
        .for("update")
    ).filter((r): r is { id: string; position: number } => r.position !== null);
    const acks = await tx
      .select({
        position: racePositionAcks.position,
        kind: racePositionAcks.kind,
        note: racePositionAcks.note,
        runnerCount: racePositionAcks.runnerCount,
      })
      .from(racePositionAcks)
      .where(eq(racePositionAcks.raceId, raceId));

    const out = applySteps(rows, acks, steps);
    if ("error" in out) return { error: out.error };

    const before = new Map(rows.map((r) => [r.id, r.position]));
    const changed = out.rows.filter((r) => before.get(r.id) !== r.position);
    if (changed.length > 0) {
      const values = sql.join(
        changed.map((r) => sql`(${r.id}::uuid, ${r.position}::int)`),
        sql`, `
      );
      await tx.execute(sql`
        update ${results} set position = v.position, updated_at = now()
        from (values ${values}) as v(id, position)
        where ${results.id} = v.id and ${results.raceId} = ${raceId}
      `);
    }

    // Acks are few and unique per (place, kind), so rewriting them avoids
    // transient unique clashes while shifting.
    const key = (a: PositionAck) =>
      `${a.position}:${a.kind}:${a.note ?? ""}:${a.runnerCount ?? ""}`;
    const acksChanged =
      acks.map(key).sort().join("|") !== out.acks.map(key).sort().join("|");
    if (acksChanged) {
      await tx.delete(racePositionAcks).where(eq(racePositionAcks.raceId, raceId));
      if (out.acks.length > 0) {
        await tx.insert(racePositionAcks).values(
          out.acks.map((a) => ({
            raceId,
            position: a.position,
            kind: a.kind,
            note: a.note ?? null,
            runnerCount: a.runnerCount ?? null,
          }))
        );
      }
    }
    return {};
  });
}

/** The runner's existing result in this race, if any — adding them again would
 * silently overwrite their place via the (race, runner) upsert. */
export async function findRunnerResultInRace(
  raceId: string,
  runnerId: string
): Promise<{ id: string; position: number | null; status: ResultStatus } | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: results.id, position: results.position, status: results.status })
    .from(results)
    .where(and(eq(results.raceId, raceId), eq(results.runnerId, runnerId)));
  return row ?? null;
}

export async function getPositionAcks(raceId: string): Promise<PositionAck[]> {
  const db = getDb();
  return db
    .select({
      position: racePositionAcks.position,
      kind: racePositionAcks.kind,
      note: racePositionAcks.note,
      runnerCount: racePositionAcks.runnerCount,
    })
    .from(racePositionAcks)
    .where(eq(racePositionAcks.raceId, raceId));
}

/** raceId -> acks, for every race in an event (the race-day board). */
export async function getPositionAcksForEvent(
  eventId: string
): Promise<Map<string, PositionAck[]>> {
  const db = getDb();
  const rows = await db
    .select({
      raceId: racePositionAcks.raceId,
      position: racePositionAcks.position,
      kind: racePositionAcks.kind,
      note: racePositionAcks.note,
      runnerCount: racePositionAcks.runnerCount,
    })
    .from(racePositionAcks)
    .innerJoin(races, eq(racePositionAcks.raceId, races.id))
    .where(eq(races.eventId, eventId));
  const byRace = new Map<string, PositionAck[]>();
  for (const { raceId, ...ack } of rows) {
    const list = byRace.get(raceId) ?? [];
    list.push(ack);
    byRace.set(raceId, list);
  }
  return byRace;
}

/** For a tie, records how many runners currently share the place (counted here, not
 * trusted from the client) so a runner added there later re-opens the flag. */
export async function setPositionAck(
  raceId: string,
  position: number,
  kind: "tie" | "gap",
  note: string | null
): Promise<void> {
  const db = getDb();
  let runnerCount: number | null = null;
  if (kind === "tie") {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(results)
      .where(and(eq(results.raceId, raceId), eq(results.position, position)));
    runnerCount = row?.count ?? null;
  }
  await db
    .insert(racePositionAcks)
    .values({ raceId, position, kind, note, runnerCount })
    .onConflictDoUpdate({
      target: [racePositionAcks.raceId, racePositionAcks.position, racePositionAcks.kind],
      set: { note, runnerCount },
    });
}

export async function clearPositionAck(
  raceId: string,
  position: number,
  kind: "tie" | "gap"
): Promise<void> {
  const db = getDb();
  await db
    .delete(racePositionAcks)
    .where(
      and(
        eq(racePositionAcks.raceId, raceId),
        eq(racePositionAcks.position, position),
        eq(racePositionAcks.kind, kind)
      )
    );
}
