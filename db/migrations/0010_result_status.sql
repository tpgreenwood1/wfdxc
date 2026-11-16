CREATE TYPE "public"."result_status" AS ENUM('finished', 'non_competitive', 'dnf');--> statement-breakpoint
ALTER TABLE "published_individual_results" ALTER COLUMN "position" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "results" ALTER COLUMN "position" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "published_individual_results" ADD COLUMN "finish_position" integer;--> statement-breakpoint
ALTER TABLE "published_individual_results" ADD COLUMN "status" "result_status" DEFAULT 'finished' NOT NULL;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "status" "result_status" DEFAULT 'finished' NOT NULL;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_position_matches_status" CHECK (("results"."status" = 'dnf') = ("results"."position" is null));--> statement-breakpoint
-- Everything published before this was a competitive finisher, so its ticket number is its place.
UPDATE "published_individual_results" SET "finish_position" = "position" WHERE "finish_position" IS NULL;