CREATE TABLE "bins" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"management_token_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "captured_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"bin_id" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"query_json" jsonb NOT NULL,
	"headers_json" jsonb NOT NULL,
	"content_type" text,
	"body_raw" text NOT NULL,
	"body_encoding" text NOT NULL,
	"body_parsed_json" jsonb,
	"body_is_json" boolean NOT NULL,
	"body_size_bytes" integer NOT NULL,
	"source_ip" text,
	"user_agent" text,
	"received_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "captured_requests" ADD CONSTRAINT "captured_requests_bin_id_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."bins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bins_expires_at_idx" ON "bins" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "captured_requests_bin_id_id_idx" ON "captured_requests" USING btree ("bin_id","id");