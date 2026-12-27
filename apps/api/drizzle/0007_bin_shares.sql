CREATE TABLE "bin_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"bin_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bin_shares" ADD CONSTRAINT "bin_shares_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bin_shares" ADD CONSTRAINT "bin_shares_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bin_shares_token_hash_idx" ON "bin_shares" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "bin_shares_bin_id_idx" ON "bin_shares" USING btree ("bin_id");