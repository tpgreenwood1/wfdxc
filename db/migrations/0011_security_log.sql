CREATE TABLE IF NOT EXISTS "access_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"school_id" uuid,
	"ip" text NOT NULL,
	"attempt_hash" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_attempts_distinct" UNIQUE NULLS NOT DISTINCT("scope","school_id","ip","attempt_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "school_activity" (
	"school_id" uuid PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"ip" text NOT NULL,
	"country" text,
	"user_agent" text,
	"path" text NOT NULL,
	"school_id" uuid,
	"count" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_events_bucket" UNIQUE NULLS NOT DISTINCT("day","kind","ip","path","school_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_attempts_at_idx" ON "access_attempts" USING btree ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_events_last_at_idx" ON "security_events" USING btree ("last_at");