CREATE TABLE "pending_deletions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"path" text NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_deletions_path_unique" UNIQUE("path")
);
--> statement-breakpoint
CREATE TABLE "report_schedule_skips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template" uuid NOT NULL,
	"portal" uuid,
	"period_start" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_schedule_skips" ADD CONSTRAINT "report_schedule_skips_template_report_templates_id_fk" FOREIGN KEY ("template") REFERENCES "public"."report_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_schedule_skips" ADD CONSTRAINT "report_schedule_skips_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_schedule_skips_template_idx" ON "report_schedule_skips" USING btree ("template","period_start");--> statement-breakpoint
CREATE INDEX "report_schedule_skips_portal_idx" ON "report_schedule_skips" USING btree ("portal");