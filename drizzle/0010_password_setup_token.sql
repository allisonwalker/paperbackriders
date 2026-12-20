CREATE TABLE "password_setup_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "password_setup_token_hash_hex" CHECK ("password_setup_token"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "password_setup_token" ADD CONSTRAINT "password_setup_token_email_members_email_fk" FOREIGN KEY ("email") REFERENCES "public"."members"("email") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "password_setup_token_email_idx" ON "password_setup_token" USING btree ("email");--> statement-breakpoint
CREATE INDEX "password_setup_token_expires_at_idx" ON "password_setup_token" USING btree ("expires_at");