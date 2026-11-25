CREATE TABLE "members" (
	"email" text PRIMARY KEY NOT NULL,
	"active" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "members_email_normalized" CHECK ("members"."email" = lower(btrim("members"."email"))),
	CONSTRAINT "members_email_has_at" CHECK ("members"."email" like '%@%' and "members"."email" not like '@%' and "members"."email" not like '%@')
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "first_name" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "last_name" text;--> statement-breakpoint
UPDATE "user"
SET
	"first_name" = CASE
		WHEN position(' ' in btrim("name")) > 0 THEN split_part(btrim("name"), ' ', 1)
		ELSE btrim("name")
	END,
	"last_name" = CASE
		WHEN position(' ' in btrim("name")) > 0 THEN btrim(substring(btrim("name") from position(' ' in btrim("name")) + 1))
		ELSE btrim("name")
	END
WHERE "first_name" is null OR "last_name" is null;--> statement-breakpoint
UPDATE "user" SET "first_name" = 'Member' WHERE "first_name" is null OR btrim("first_name") = '';--> statement-breakpoint
UPDATE "user" SET "last_name" = 'Member' WHERE "last_name" is null OR btrim("last_name") = '';--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "first_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "last_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_first_name_present" CHECK (btrim("user"."first_name") <> '');--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_last_name_present" CHECK (btrim("user"."last_name") <> '');
