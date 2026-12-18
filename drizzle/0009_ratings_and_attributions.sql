CREATE TABLE "book_attributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pick_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"user_id" text,
	"chosen_by_group" boolean DEFAULT false NOT NULL,
	CONSTRAINT "book_attributions_pick_slot" UNIQUE("pick_id","slot"),
	CONSTRAINT "book_attributions_slot_valid" CHECK ("book_attributions"."slot" in ('main', 'also')),
	CONSTRAINT "book_attributions_member_or_group" CHECK (("book_attributions"."user_id" is not null and "book_attributions"."chosen_by_group" = false) or ("book_attributions"."user_id" is null and "book_attributions"."chosen_by_group" = true))
);
--> statement-breakpoint
CREATE TABLE "ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pick_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"user_id" text NOT NULL,
	"stars" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ratings_pick_slot_user" UNIQUE("pick_id","slot","user_id"),
	CONSTRAINT "ratings_slot_valid" CHECK ("ratings"."slot" in ('main', 'also')),
	CONSTRAINT "ratings_stars_range" CHECK ("ratings"."stars" >= 1 and "ratings"."stars" <= 5)
);
--> statement-breakpoint
ALTER TABLE "book_attributions" ADD CONSTRAINT "book_attributions_pick_id_picks_id_fk" FOREIGN KEY ("pick_id") REFERENCES "public"."picks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_attributions" ADD CONSTRAINT "book_attributions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_pick_id_picks_id_fk" FOREIGN KEY ("pick_id") REFERENCES "public"."picks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE FUNCTION "public"."enforce_pick_slot_has_book"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	pick_kind text;
	pick_also_title text;
BEGIN
	SELECT "kind", "also_title" INTO pick_kind, pick_also_title
	FROM "public"."picks"
	WHERE "id" = NEW."pick_id"
	FOR SHARE;

	IF NOT FOUND THEN
		RETURN NEW;
	END IF;

	IF pick_kind <> 'book' THEN
		RAISE EXCEPTION 'Prompt months cannot store %', TG_TABLE_NAME
			USING ERRCODE = '23514';
	END IF;

	IF NEW."slot" = 'also' AND pick_also_title IS NULL THEN
		RAISE EXCEPTION 'Empty second-book slot cannot store %', TG_TABLE_NAME
			USING ERRCODE = '23514';
	END IF;

	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "ratings_require_book_slot"
BEFORE INSERT OR UPDATE OF "pick_id", "slot" ON "public"."ratings"
FOR EACH ROW EXECUTE FUNCTION "public"."enforce_pick_slot_has_book"();--> statement-breakpoint
CREATE TRIGGER "book_attributions_require_book_slot"
BEFORE INSERT OR UPDATE OF "pick_id", "slot" ON "public"."book_attributions"
FOR EACH ROW EXECUTE FUNCTION "public"."enforce_pick_slot_has_book"();--> statement-breakpoint
CREATE FUNCTION "public"."enforce_picks_no_orphaned_slot_rows"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."kind" <> 'book' THEN
		IF EXISTS (SELECT 1 FROM "public"."ratings" WHERE "pick_id" = NEW."id")
			OR EXISTS (SELECT 1 FROM "public"."book_attributions" WHERE "pick_id" = NEW."id") THEN
			RAISE EXCEPTION 'Delete ratings and book attributions before converting a pick to a prompt'
				USING ERRCODE = '23514';
		END IF;
	ELSIF NEW."also_title" IS NULL AND OLD."also_title" IS NOT NULL THEN
		IF EXISTS (SELECT 1 FROM "public"."ratings" WHERE "pick_id" = NEW."id" AND "slot" = 'also')
			OR EXISTS (SELECT 1 FROM "public"."book_attributions" WHERE "pick_id" = NEW."id" AND "slot" = 'also') THEN
			RAISE EXCEPTION 'Delete also-slot ratings and book attributions before clearing the second book'
				USING ERRCODE = '23514';
		END IF;
	END IF;

	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "picks_no_orphaned_slot_rows"
AFTER UPDATE OF "kind", "also_title" ON "public"."picks"
FOR EACH ROW EXECUTE FUNCTION "public"."enforce_picks_no_orphaned_slot_rows"();