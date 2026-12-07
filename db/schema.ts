import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  timestamp,
  date,
  unique,
  check,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const yearGroupEnum = pgEnum("year_group", [
  "reception",
  "y1",
  "y2",
  "y3",
  "y4",
  "y5",
  "y6",
]);

export const genderEnum = pgEnum("gender", ["boys", "girls"]);

export const raceStatusEnum = pgEnum("race_status", [
  "open",
  "closed",
  "cancelled",
]);

export const schools = pgTable("schools", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  // URL name for the teacher home page (/school/[slug]). Set once at creation and
  // deliberately not updated on rename, so bookmarked links keep working.
  slug: text("slug").notNull().unique(),
  // Short code a teacher types once per phone to unlock /school/[slug]. Stored in
  // plain text so the admin can read it out; regenerating it logs out every device.
  accessCode: text("access_code").notNull(),
});

export const seasons = pgTable("seasons", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  minRacesRequired: integer("min_races_required").notNull().default(4),
});

export const events = pgTable("events", {
  id: uuid("id").defaultRandom().primaryKey(),
  seasonId: uuid("season_id")
    .notNull()
    .references(() => seasons.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  date: date("date").notNull(),
  location: text("location"),
});

// Additions beyond the spec's literal schema: published_at / published_result_count
// support the admin "diverged from published snapshot" warning (see plan Phase 3).
export const races = pgTable(
  "races",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    yearGroup: yearGroupEnum("year_group").notNull(),
    gender: genderEnum("gender").notNull(),
    status: raceStatusEnum("status").notNull().default("open"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedResultCount: integer("published_result_count"),
    // Set by db:prune when runners in this race were deleted (taking their live results
    // with them). Its published snapshot is then final — republishing from what's left
    // of the live results would silently drop those runners.
    prunedAt: timestamp("pruned_at", { withTimezone: true }),
  },
  (table) => ({
    eventYearGenderUnique: unique().on(
      table.eventId,
      table.yearGroup,
      table.gender
    ),
  })
);

export const runners = pgTable("runners", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id")
    .notNull()
    .references(() => schools.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Soft-delete for a runner who's aged out/graduated — never hard-deleted, since
  // results.runner_id cascades on delete and would destroy their historical results.
  // Null = active. Set = hidden from roster pickers and search by default, but the
  // row (and all their past results) stays intact and can be reactivated.
  retiredAt: timestamp("retired_at", { withTimezone: true }),
});

export const runnerAliases = pgTable("runner_aliases", {
  id: uuid("id").defaultRandom().primaryKey(),
  runnerId: uuid("runner_id")
    .notNull()
    .references(() => runners.id, { onDelete: "cascade" }),
  alias: text("alias").notNull(),
});

// How a runner's race ended. 'non_competitive' = ran and crossed the line (so they hold
// a finish-funnel number) but isn't scored — e.g. racing out of their age group. Runners
// behind them move up a league place, worked out at publish (lib/leaguePlaces.ts), so
// `position` always stays the number on their ticket. 'dnf' = started, didn't finish:
// no position at all.
export const resultStatusEnum = pgEnum("result_status", [
  "finished",
  "non_competitive",
  "dnf",
]);

export const results = pgTable(
  "results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    raceId: uuid("race_id")
      .notNull()
      .references(() => races.id, { onDelete: "cascade" }),
    runnerId: uuid("runner_id")
      .notNull()
      .references(() => runners.id, { onDelete: "cascade" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    // Finish-funnel (ticket) number. Null only for a DNF.
    position: integer("position"),
    status: resultStatusEnum("status").notNull().default("finished"),
    submittedBy: text("submitted_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    raceRunnerUnique: unique().on(table.raceId, table.runnerId),
    positionMatchesStatus: check(
      "results_position_matches_status",
      sql`(${table.status} = 'dnf') = (${table.position} is null)`
    ),
  })
);

export const submissionTokens = pgTable(
  "submission_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    raceId: uuid("race_id")
      .notNull()
      .references(() => races.id, { onDelete: "cascade" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    token: uuid("token").defaultRandom().notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => ({
    raceSchoolUnique: unique().on(table.raceId, table.schoolId),
  })
);

// One row per (school, event) — created lazily the first time a hub link is needed,
// not pre-generated for every school when the event is set up (unlike submissionTokens).
export const eventSchoolTokens = pgTable(
  "event_school_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    token: uuid("token").defaultRandom().notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    eventSchoolUnique: unique().on(table.eventId, table.schoolId),
  })
);

// Records a merge-candidate pair the admin has manually reviewed and confirmed are
// two different kids, not a name variant of the same kid — so findMergeCandidates
// stops resurfacing it on every visit to the roster tool. Rows are always stored with
// runnerAId as the lexicographically-smaller id, matching findMergeCandidates' own
// r1.id < r2.id ordering, so a pair only ever needs one row regardless of which side
// the admin dismissed from.
export const dismissedMergeCandidates = pgTable(
  "dismissed_merge_candidates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runnerAId: uuid("runner_a_id")
      .notNull()
      .references(() => runners.id, { onDelete: "cascade" }),
    runnerBId: uuid("runner_b_id")
      .notNull()
      .references(() => runners.id, { onDelete: "cascade" }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    pairUnique: unique().on(table.runnerAId, table.runnerBId),
  })
);

export const positionAckKindEnum = pgEnum("position_ack_kind", ["tie", "gap"]);

// The admin's "this is fine" on a flagged place in a race: 'tie' = two runners share
// this position and both keep it; 'gap' = nobody from a league school finished here
// (non-league runner, lost ticket). Acknowledged places stop counting as open issues.
export const racePositionAcks = pgTable(
  "race_position_acks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    raceId: uuid("race_id")
      .notNull()
      .references(() => races.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: positionAckKindEnum("kind").notNull(),
    note: text("note"),
    // Ties only: how many runners shared the place when it was accepted, so a later
    // runner on the same place is flagged again. Null on rows from before this column.
    runnerCount: integer("runner_count"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    racePositionKindUnique: unique().on(table.raceId, table.position, table.kind),
  })
);

export const raceSchoolStateEnum = pgEnum("race_school_state", ["done", "no_runners"]);

// A school's confirmation for one race: 'done' = all its runners are entered,
// 'no_runners' = it had nobody in this race. Absent = still entering / not started.
// Lets the admin chase list tell "hasn't entered yet" apart from "had no runners".
export const raceSchoolStatus = pgTable(
  "race_school_status",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    raceId: uuid("race_id")
      .notNull()
      .references(() => races.id, { onDelete: "cascade" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    state: raceSchoolStateEnum("state").notNull(),
    setBy: text("set_by").notNull(), // 'teacher' | 'admin'
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    raceSchoolUnique: unique().on(table.raceId, table.schoolId),
  })
);

export const publishedIndividualResults = pgTable(
  "published_individual_results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    raceId: uuid("race_id")
      .notNull()
      .references(() => races.id, { onDelete: "cascade" }),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id, { onDelete: "cascade" }),
    yearGroup: yearGroupEnum("year_group").notNull(),
    gender: genderEnum("gender").notNull(),
    runnerId: uuid("runner_id").references(() => runners.id, {
      onDelete: "set null",
    }),
    runnerName: text("runner_name").notNull(),
    schoolId: uuid("school_id").references(() => schools.id, {
      onDelete: "set null",
    }),
    schoolName: text("school_name").notNull(),
    // League place: the ticket number less any non-competitive runners ahead. Null for
    // non-competitive runners and DNFs — they're shown ("NC" / "DNF") but not placed.
    position: integer("position"),
    // Ticket number, for showing the field in finish order. Null for a DNF.
    finishPosition: integer("finish_position"),
    status: resultStatusEnum("status").notNull().default("finished"),
    publishedAt: timestamp("published_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  }
);

export const publishedTeamResults = pgTable("published_team_results", {
  id: uuid("id").defaultRandom().primaryKey(),
  raceId: uuid("race_id")
    .notNull()
    .references(() => races.id, { onDelete: "cascade" }),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  seasonId: uuid("season_id")
    .notNull()
    .references(() => seasons.id, { onDelete: "cascade" }),
  yearGroup: yearGroupEnum("year_group").notNull(),
  gender: genderEnum("gender").notNull(),
  schoolId: uuid("school_id").references(() => schools.id, {
    onDelete: "set null",
  }),
  schoolName: text("school_name").notNull(),
  scoringCount: integer("scoring_count").notNull(),
  scoreSum: integer("score_sum").notNull(),
  rank: integer("rank").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------------
// Security log, guessing limit and school "last seen" (lib/securityLog.ts).
// These hold IP addresses, so db:backup leaves them out (EXCLUDED_TABLES in
// scripts/backup-db.ts) and db:restore ignores them. No foreign keys on purpose:
// restore TRUNCATEs schools, which a reference from here would block.
// ---------------------------------------------------------------------------------

/** One row per (day, kind, ip, path, school) with a counter, so a bot hammering a
 * URL grows `count` rather than the table. Trimmed after 90 days. */
export const securityEvents = pgTable(
  "security_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    day: date("day").notNull(),
    kind: text("kind").notNull(),
    ip: text("ip").notNull(),
    country: text("country"),
    userAgent: text("user_agent"),
    path: text("path").notNull(),
    schoolId: uuid("school_id"),
    count: integer("count").notNull().default(1),
    firstAt: timestamp("first_at", { withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    bucket: unique("security_events_bucket")
      .on(t.day, t.kind, t.ip, t.path, t.schoolId)
      .nullsNotDistinct(),
    lastAtIdx: index("security_events_last_at_idx").on(t.lastAt),
  })
);

/** Failed admin sign-ins / school codes, one row per distinct attempt (a hash, never
 * the attempt itself), for the guessing limit. Cleared on success, on a new school
 * code, or by the admin's Unblock button; rows over a day old are deleted. */
export const accessAttempts = pgTable(
  "access_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: text("scope").notNull(), // 'admin' | 'school'
    schoolId: uuid("school_id"),
    ip: text("ip").notNull(),
    attemptHash: text("attempt_hash").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    distinctAttempt: unique("access_attempts_distinct")
      .on(t.scope, t.schoolId, t.ip, t.attemptHash)
      .nullsNotDistinct(),
    atIdx: index("access_attempts_at_idx").on(t.at),
  })
);

/** When a teacher last had a school page open (throttled to one write per 10 min). */
export const schoolActivity = pgTable("school_activity", {
  schoolId: uuid("school_id").primaryKey(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
});
