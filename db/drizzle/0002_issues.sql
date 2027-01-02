CREATE TABLE "alert_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"user" uuid NOT NULL,
	"email" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "report_delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"error_message" text,
	"date_sent" timestamp with time zone,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_rule_recipients" (
	"rule" uuid NOT NULL,
	"user" uuid NOT NULL,
	CONSTRAINT "alert_rule_recipients_rule_user_pk" PRIMARY KEY("rule","user")
);
--> statement-breakpoint
CREATE TABLE "alert_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"level" text NOT NULL,
	"environments" text[],
	"workflows" text[],
	"frequency" text NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_updated" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_rules_level_check" CHECK ("alert_rules"."level" IN ('warn', 'error')),
	CONSTRAINT "alert_rules_frequency_check" CHECK ("alert_rules"."frequency" IN ('new', 'every')),
	CONSTRAINT "alert_rules_environments_check" CHECK (cardinality("alert_rules"."environments") > 0),
	CONSTRAINT "alert_rules_workflows_check" CHECK (cardinality("alert_rules"."workflows") > 0)
);
--> statement-breakpoint
CREATE TABLE "issue_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "issue_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"issue" uuid NOT NULL,
	"type" text NOT NULL,
	"author" uuid,
	"body" text,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_events_type_check" CHECK ("issue_events"."type" IN ('commented', 'resolved', 'muted', 'unmuted', 'reopened', 'recurred')),
	CONSTRAINT "issue_events_body_check" CHECK (("issue_events"."type" = 'commented') = ("issue_events"."body" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "issue_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "issue_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"issue" uuid NOT NULL,
	"trace" uuid,
	"reason" text,
	"pending" boolean DEFAULT false NOT NULL,
	"date_created" timestamp with time zone NOT NULL,
	CONSTRAINT "issue_runs_reason_check" CHECK ("issue_runs"."reason" IN ('new', 'reopened', 'returned'))
);
--> statement-breakpoint
CREATE TABLE "issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"kind" text DEFAULT 'alert' NOT NULL,
	"environment" text,
	"name" text NOT NULL,
	"level" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"run_count" integer DEFAULT 1 NOT NULL,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	"date_actioned" timestamp with time zone,
	"date_reopened" timestamp with time zone,
	CONSTRAINT "issues_kind_check" CHECK ("issues"."kind" IN ('alert', 'ingest')),
	CONSTRAINT "issues_level_check" CHECK ("issues"."level" IN ('warn', 'error')),
	CONSTRAINT "issues_status_check" CHECK ("issues"."status" IN ('open', 'resolved', 'muted'))
);
--> statement-breakpoint
ALTER TABLE "alert_emails" ADD CONSTRAINT "alert_emails_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_emails" ADD CONSTRAINT "alert_emails_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_rule_recipients" ADD CONSTRAINT "alert_rule_recipients_rule_alert_rules_id_fk" FOREIGN KEY ("rule") REFERENCES "public"."alert_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_rule_recipients" ADD CONSTRAINT "alert_rule_recipients_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_events" ADD CONSTRAINT "issue_events_issue_issues_id_fk" FOREIGN KEY ("issue") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_events" ADD CONSTRAINT "issue_events_author_users_id_fk" FOREIGN KEY ("author") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_runs" ADD CONSTRAINT "issue_runs_issue_issues_id_fk" FOREIGN KEY ("issue") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_runs" ADD CONSTRAINT "issue_runs_trace_traces_id_fk" FOREIGN KEY ("trace") REFERENCES "public"."traces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_emails_project_idx" ON "alert_emails" USING btree ("project","date_created");--> statement-breakpoint
CREATE INDEX "alert_emails_pending_idx" ON "alert_emails" USING btree ("date_created") WHERE "alert_emails"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "alert_rule_recipients_user_idx" ON "alert_rule_recipients" USING btree ("user");--> statement-breakpoint
CREATE INDEX "alert_rules_project_idx" ON "alert_rules" USING btree ("project");--> statement-breakpoint
CREATE INDEX "issue_events_issue_idx" ON "issue_events" USING btree ("issue","date_created");--> statement-breakpoint
CREATE INDEX "issue_runs_issue_idx" ON "issue_runs" USING btree ("issue","date_created");--> statement-breakpoint
CREATE UNIQUE INDEX "issue_runs_trace_issue_unique" ON "issue_runs" USING btree ("trace","issue");--> statement-breakpoint
CREATE INDEX "issue_runs_pending_idx" ON "issue_runs" USING btree ("issue") WHERE "issue_runs"."pending";--> statement-breakpoint
CREATE UNIQUE INDEX "issues_project_fingerprint_unique" ON "issues" USING btree ("project","fingerprint");--> statement-breakpoint
CREATE INDEX "issues_project_status_idx" ON "issues" USING btree ("project","status");