ALTER TABLE "bins" ALTER COLUMN "management_token_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bins" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "bins" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "bins" ADD CONSTRAINT "bins_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bins" ADD CONSTRAINT "bins_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bins_workspace_id_created_at_idx" ON "bins" USING btree ("workspace_id","created_at");