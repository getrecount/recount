CREATE TYPE "public"."report_delivery_status" AS ENUM('pending', 'sent', 'failed');--> statement-breakpoint
CREATE TYPE "public"."report_kind" AS ENUM('summary', 'export');--> statement-breakpoint
CREATE TYPE "public"."report_label_kind" AS ENUM('workflow', 'reason');--> statement-breakpoint
CREATE TYPE "public"."report_retention" AS ENUM('90d', '6m', '1y', '2y', '3y', '7y', 'forever');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('pending', 'complete', 'failed');--> statement-breakpoint
CREATE TYPE "public"."retention_period" AS ENUM('1d', '7d', '30d', '90d', '1y');--> statement-breakpoint
CREATE TYPE "public"."span_type" AS ENUM('message', 'json', 'table', 'http', 'chart', 'llm', 'image', 'db', 'group');--> statement-breakpoint
CREATE TYPE "public"."team_member_role" AS ENUM('admin', 'developer', 'member');--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"name" text NOT NULL,
	"key_id" text NOT NULL,
	"key_secret" text NOT NULL,
	"sandbox" boolean DEFAULT false NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"last_used" timestamp,
	CONSTRAINT "api_keys_key_id_unique" UNIQUE("key_id")
);
--> statement-breakpoint
CREATE TABLE "auth_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL,
	"date_consumed" timestamp,
	"device" uuid
);
--> statement-breakpoint
CREATE TABLE "environment_purges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"environment" text NOT NULL,
	"requested_by" uuid,
	"requested_by_email" text NOT NULL,
	"code_hash" text NOT NULL,
	"code_attempts" integer DEFAULT 0 NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_code_expires" timestamp with time zone NOT NULL,
	"date_confirmed" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"traces_deleted" bigint DEFAULT 0 NOT NULL,
	"records_deleted" bigint DEFAULT 0 NOT NULL,
	"date_completed" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ingest_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"trace_name" text,
	"errors" jsonb NOT NULL,
	"sandbox" boolean DEFAULT false NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team" uuid NOT NULL,
	"email" text NOT NULL,
	"role" "team_member_role" DEFAULT 'member' NOT NULL,
	"token" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL,
	CONSTRAINT "invitations_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "oauth_access_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"grant" uuid NOT NULL,
	"date_expires" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_authorizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"scopes" text[] NOT NULL,
	"state" text,
	"user" uuid,
	"code_hash" text,
	"grant" uuid,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL,
	"date_consumed" timestamp,
	CONSTRAINT "oauth_authorizations_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "oauth_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"info" jsonb NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_last_authorized" timestamp
);
--> statement-breakpoint
CREATE TABLE "oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client" text NOT NULL,
	"user" uuid NOT NULL,
	"scopes" text[] NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"previous_refresh_token_hash" text,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_refresh_expires" timestamp NOT NULL,
	"date_last_used" timestamp,
	CONSTRAINT "oauth_grants_refresh_token_hash_unique" UNIQUE("refresh_token_hash"),
	CONSTRAINT "oauth_grants_previous_refresh_token_hash_unique" UNIQUE("previous_refresh_token_hash")
);
--> statement-breakpoint
CREATE TABLE "portal_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"portal" uuid NOT NULL,
	"name" text NOT NULL,
	"key_id" text NOT NULL,
	"key_secret" text NOT NULL,
	"created_by" uuid,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used" timestamp with time zone,
	CONSTRAINT "portal_api_keys_key_id_unique" UNIQUE("key_id")
);
--> statement-breakpoint
CREATE TABLE "portal_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"token" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"portal" uuid NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL,
	CONSTRAINT "portal_invitations_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "portal_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user" uuid NOT NULL,
	"portal" uuid NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portal_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"portal" uuid NOT NULL,
	"project" uuid NOT NULL,
	"team" uuid NOT NULL,
	"label" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"metadata_filter" jsonb,
	"shared_workflows" text[] DEFAULT '{}'::text[] NOT NULL,
	"rollups_rebuild_at" timestamp with time zone,
	"rollups_rebuild_from" date,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_updated" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portal_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"portal" uuid NOT NULL,
	"owner" uuid,
	"record_set" uuid NOT NULL,
	"name" text NOT NULL,
	"view" jsonb NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_updated" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"branding" jsonb,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_updated" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "portal_id_team_unique" UNIQUE("id","team")
);
--> statement-breakpoint
CREATE TABLE "project_exception_log" (
	"trace" uuid PRIMARY KEY NOT NULL,
	"project" uuid NOT NULL,
	"date" date NOT NULL,
	"date_created" timestamp with time zone NOT NULL,
	"name" text NOT NULL,
	"environment" text,
	"status" text NOT NULL,
	"reasons" jsonb NOT NULL,
	"portal_reasons" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_lookup_urls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lookup" uuid NOT NULL,
	"environment" text NOT NULL,
	"url" text NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_updated" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_lookups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"metadata_key" text NOT NULL,
	"other_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"url" text NOT NULL,
	"portal_visible" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_updated" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_lookups_kind_check" CHECK ("project_lookups"."kind" IN ('fetch', 'link'))
);
--> statement-breakpoint
CREATE TABLE "project_summary_days" (
	"project" uuid NOT NULL,
	"date" date NOT NULL,
	"roll_count" integer DEFAULT 0 NOT NULL,
	"date_rolled" timestamp with time zone,
	"timezone" text,
	"late_write_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	CONSTRAINT "project_summary_days_project_date_pk" PRIMARY KEY("project","date")
);
--> statement-breakpoint
CREATE TABLE "project_trace_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"portal" uuid,
	"date" date NOT NULL,
	"environment" text,
	"name" text NOT NULL,
	"total_traces" integer NOT NULL,
	"error_traces" integer NOT NULL,
	"warn_traces" integer NOT NULL,
	"duration_sum_ms" bigint NOT NULL,
	"durations" integer[] NOT NULL,
	"error_reasons" jsonb NOT NULL,
	"numeric_sums" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"span_count" integer,
	"last_seen" timestamp with time zone,
	"warn_reasons" jsonb,
	"last_status" text,
	CONSTRAINT "project_trace_summaries_unique" UNIQUE NULLS NOT DISTINCT("project","portal","date","environment","name")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"team" uuid NOT NULL,
	"timezone" text DEFAULT 'Australia/Sydney' NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_updated" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_id_team_unique" UNIQUE("id","team")
);
--> statement-breakpoint
CREATE TABLE "queue_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "queue_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"queue" text NOT NULL,
	"body" text NOT NULL,
	"receive_count" integer DEFAULT 0 NOT NULL,
	"visible_at" timestamp with time zone DEFAULT now() NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_set_versions" (
	"record_set" uuid NOT NULL,
	"version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"created_by" uuid,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_set_versions_record_set_version_pk" PRIMARY KEY("record_set","version")
);
--> statement-breakpoint
CREATE TABLE "record_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"name" text NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"retention" text DEFAULT '2y' NOT NULL,
	"rebuild_at" timestamp with time zone,
	"rebuild_from" date,
	"created_by" uuid,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_updated" timestamp with time zone DEFAULT now() NOT NULL,
	"date_deleted" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "report_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report" uuid NOT NULL,
	"audience" text NOT NULL,
	"user" uuid,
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
CREATE TABLE "report_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report" uuid NOT NULL,
	"kind" text NOT NULL,
	"block" text,
	"path" text,
	"sha256" text NOT NULL,
	"bytes" bigint NOT NULL,
	"rows" integer,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"portal" uuid,
	"kind" "report_label_kind" NOT NULL,
	"raw" text NOT NULL,
	"label" text NOT NULL,
	CONSTRAINT "report_labels_unique" UNIQUE NULLS NOT DISTINCT("project","portal","kind","raw")
);
--> statement-breakpoint
CREATE TABLE "report_template_portals" (
	"template" uuid NOT NULL,
	"portal" uuid NOT NULL,
	CONSTRAINT "report_template_portals_template_portal_pk" PRIMARY KEY("template","portal")
);
--> statement-breakpoint
CREATE TABLE "report_template_versions" (
	"template" uuid NOT NULL,
	"version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"created_by" uuid,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_template_versions_template_version_pk" PRIMARY KEY("template","version")
);
--> statement-breakpoint
CREATE TABLE "report_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"portal" uuid,
	"all_portals" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"current_version" integer DEFAULT 1 NOT NULL,
	"scheduled" boolean DEFAULT false NOT NULL,
	"date_scheduled" timestamp with time zone,
	"recipients" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"retention" "report_retention" DEFAULT '1y' NOT NULL,
	"created_by" uuid,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_updated" timestamp with time zone DEFAULT now() NOT NULL,
	"date_deleted" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"kind" "report_kind" DEFAULT 'summary' NOT NULL,
	"template" uuid,
	"template_version" integer,
	"definition" jsonb,
	"record_sets" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"portal" uuid,
	"supersedes" uuid,
	"status" "report_status" DEFAULT 'pending' NOT NULL,
	"scheduled" boolean NOT NULL,
	"triggered_by" uuid,
	"triggered_by_api_key" uuid,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"timezone" text NOT NULL,
	"resolved_filter" jsonb NOT NULL,
	"final" boolean NOT NULL,
	"snapshot_path" text,
	"snapshot_hash" text,
	"pdf_path" text,
	"pdf_hash" text,
	"attention_count" integer,
	"error_message" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"date_figures_changed" timestamp with time zone,
	"date_deliveries_queued" timestamp with time zone,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_expires" timestamp with time zone,
	"date_deleted" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "reports_summary_has_template" CHECK ("reports"."kind" = 'export' OR ("reports"."template" IS NOT NULL AND "reports"."template_version" IS NOT NULL)),
	CONSTRAINT "reports_export_has_definition" CHECK ("reports"."kind" = 'summary' OR "reports"."definition" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "sandbox_spans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trace" uuid NOT NULL,
	"type" "span_type" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"input" jsonb,
	"output" jsonb,
	"metadata" jsonb,
	"alerts" jsonb,
	"duration_ms" integer,
	"order" integer NOT NULL,
	"parent_order" integer,
	"public" boolean DEFAULT false NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sandbox_traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"name" text NOT NULL,
	"metadata" jsonb,
	"environment" text,
	"duration_ms" integer,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"user_agent" text,
	"ip" text,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "spans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trace" uuid NOT NULL,
	"type" "span_type" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"input" jsonb,
	"output" jsonb,
	"metadata" jsonb,
	"alerts" jsonb,
	"duration_ms" integer,
	"order" integer NOT NULL,
	"parent_order" integer,
	"public" boolean DEFAULT false NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_entitlements" (
	"team" uuid PRIMARY KEY NOT NULL,
	"portals" boolean DEFAULT true NOT NULL,
	"mcp" boolean DEFAULT true NOT NULL,
	"reports" boolean DEFAULT true NOT NULL,
	"report_scheduling" boolean DEFAULT true NOT NULL,
	"audit_records" boolean DEFAULT true NOT NULL,
	"monthly_span_quota" bigint,
	"max_ingest_bytes" integer,
	"max_retention_days" integer,
	"max_projects" integer,
	"max_members" integer,
	"max_portals" integer,
	"report_retention" "report_retention"[],
	"usage_period_start" timestamp with time zone,
	"usage_period_end" timestamp with time zone,
	"ingest_blocked_reason" text,
	"date_updated" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team" uuid NOT NULL,
	"user" uuid NOT NULL,
	"role" "team_member_role" DEFAULT 'member' NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_updated" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"owner" uuid NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_updated" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "teams_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "trace_archive" (
	"trace" uuid PRIMARY KEY NOT NULL,
	"project" uuid NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"environment" text,
	"object_key" text NOT NULL,
	"offset" bigint NOT NULL,
	"length" integer NOT NULL,
	"sha256" text NOT NULL,
	"date_archived" timestamp with time zone DEFAULT now() NOT NULL,
	"date_expires" timestamp with time zone NOT NULL,
	"date_erased" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "trace_records" (
	"project" uuid NOT NULL,
	"record_set" uuid NOT NULL,
	"record_set_version" integer NOT NULL,
	"trace" uuid NOT NULL,
	"child_order" integer,
	"item" integer,
	"date" date NOT NULL,
	"date_created" timestamp with time zone NOT NULL,
	"name" text NOT NULL,
	"environment" text,
	"status" text,
	"metadata" jsonb,
	"values" jsonb NOT NULL,
	"problems" jsonb,
	"alerts" jsonb,
	"private_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"child_public" boolean DEFAULT true NOT NULL,
	CONSTRAINT "trace_records_unique" UNIQUE NULLS NOT DISTINCT("record_set","date","trace","child_order")
) PARTITION BY RANGE ("date");
--> statement-breakpoint
-- Partitioned by month by hand: drizzle-kit can't declare it (schema.ts).
-- Monthly partitions are created ahead of the roll-up by
-- ensureRecordPartitions (db/records.ts); none exist until then.
--> statement-breakpoint
CREATE TABLE "traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" uuid NOT NULL,
	"name" text NOT NULL,
	"metadata" jsonb,
	"environment" text,
	"duration_ms" integer,
	"retention_period" "retention_period" DEFAULT '30d' NOT NULL,
	"date_created" timestamp with time zone DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trusted_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_expires" timestamp NOT NULL,
	CONSTRAINT "trusted_devices_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "usage_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team" uuid NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"spans_ingested" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL,
	"last_sign_in_at" timestamp,
	"last_sign_in_ip" text,
	"date_created" timestamp DEFAULT now() NOT NULL,
	"date_updated" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_codes" ADD CONSTRAINT "auth_codes_device_trusted_devices_id_fk" FOREIGN KEY ("device") REFERENCES "public"."trusted_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_purges" ADD CONSTRAINT "environment_purges_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_purges" ADD CONSTRAINT "environment_purges_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingest_failures" ADD CONSTRAINT "ingest_failures_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_team_teams_id_fk" FOREIGN KEY ("team") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "oauth_access_tokens_grant_oauth_grants_id_fk" FOREIGN KEY ("grant") REFERENCES "public"."oauth_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_authorizations" ADD CONSTRAINT "oauth_authorizations_client_oauth_clients_id_fk" FOREIGN KEY ("client") REFERENCES "public"."oauth_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_authorizations" ADD CONSTRAINT "oauth_authorizations_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_authorizations" ADD CONSTRAINT "oauth_authorizations_grant_oauth_grants_id_fk" FOREIGN KEY ("grant") REFERENCES "public"."oauth_grants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_client_oauth_clients_id_fk" FOREIGN KEY ("client") REFERENCES "public"."oauth_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_api_keys" ADD CONSTRAINT "portal_api_keys_portal_portals_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_api_keys" ADD CONSTRAINT "portal_api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_portal_portals_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_members" ADD CONSTRAINT "portal_members_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_members" ADD CONSTRAINT "portal_members_portal_portals_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_projects" ADD CONSTRAINT "portal_projects_portal_team_fk" FOREIGN KEY ("portal","team") REFERENCES "public"."portals"("id","team") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_projects" ADD CONSTRAINT "portal_projects_project_team_fk" FOREIGN KEY ("project","team") REFERENCES "public"."projects"("id","team") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_views" ADD CONSTRAINT "portal_views_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_views" ADD CONSTRAINT "portal_views_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_views" ADD CONSTRAINT "portal_views_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_views" ADD CONSTRAINT "portal_views_record_set_record_sets_id_fk" FOREIGN KEY ("record_set") REFERENCES "public"."record_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portals" ADD CONSTRAINT "portals_team_teams_id_fk" FOREIGN KEY ("team") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_exception_log" ADD CONSTRAINT "project_exception_log_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_lookup_urls" ADD CONSTRAINT "project_lookup_urls_lookup_project_lookups_id_fk" FOREIGN KEY ("lookup") REFERENCES "public"."project_lookups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_lookups" ADD CONSTRAINT "project_lookups_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_lookups" ADD CONSTRAINT "project_lookups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_summary_days" ADD CONSTRAINT "project_summary_days_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_trace_summaries" ADD CONSTRAINT "project_trace_summaries_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_trace_summaries" ADD CONSTRAINT "project_trace_summaries_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_team_teams_id_fk" FOREIGN KEY ("team") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_set_versions" ADD CONSTRAINT "record_set_versions_record_set_record_sets_id_fk" FOREIGN KEY ("record_set") REFERENCES "public"."record_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_set_versions" ADD CONSTRAINT "record_set_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_sets" ADD CONSTRAINT "record_sets_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_sets" ADD CONSTRAINT "record_sets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_report_reports_id_fk" FOREIGN KEY ("report") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_files" ADD CONSTRAINT "report_files_report_reports_id_fk" FOREIGN KEY ("report") REFERENCES "public"."reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_labels" ADD CONSTRAINT "report_labels_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_labels" ADD CONSTRAINT "report_labels_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_template_portals" ADD CONSTRAINT "report_template_portals_template_report_templates_id_fk" FOREIGN KEY ("template") REFERENCES "public"."report_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_template_portals" ADD CONSTRAINT "report_template_portals_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_template_versions" ADD CONSTRAINT "report_template_versions_template_report_templates_id_fk" FOREIGN KEY ("template") REFERENCES "public"."report_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_template_versions" ADD CONSTRAINT "report_template_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_template_report_templates_id_fk" FOREIGN KEY ("template") REFERENCES "public"."report_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_portal_portal_projects_id_fk" FOREIGN KEY ("portal") REFERENCES "public"."portal_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_supersedes_reports_id_fk" FOREIGN KEY ("supersedes") REFERENCES "public"."reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_triggered_by_users_id_fk" FOREIGN KEY ("triggered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_triggered_by_api_key_portal_api_keys_id_fk" FOREIGN KEY ("triggered_by_api_key") REFERENCES "public"."portal_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_template_version_fk" FOREIGN KEY ("template","template_version") REFERENCES "public"."report_template_versions"("template","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sandbox_spans" ADD CONSTRAINT "sandbox_spans_trace_sandbox_traces_id_fk" FOREIGN KEY ("trace") REFERENCES "public"."sandbox_traces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sandbox_traces" ADD CONSTRAINT "sandbox_traces_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spans" ADD CONSTRAINT "spans_trace_traces_id_fk" FOREIGN KEY ("trace") REFERENCES "public"."traces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_entitlements" ADD CONSTRAINT "team_entitlements_team_teams_id_fk" FOREIGN KEY ("team") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_teams_id_fk" FOREIGN KEY ("team") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_archive" ADD CONSTRAINT "trace_archive_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_records" ADD CONSTRAINT "trace_records_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_records" ADD CONSTRAINT "trace_records_record_set_record_sets_id_fk" FOREIGN KEY ("record_set") REFERENCES "public"."record_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traces" ADD CONSTRAINT "traces_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_team_teams_id_fk" FOREIGN KEY ("team") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_keys_project_idx" ON "api_keys" USING btree ("project");--> statement-breakpoint
CREATE INDEX "auth_codes_email_created_idx" ON "auth_codes" USING btree ("email","date_created");--> statement-breakpoint
CREATE INDEX "environment_purges_project_date_idx" ON "environment_purges" USING btree ("project","date_created");--> statement-breakpoint
CREATE INDEX "environment_purges_requested_by_idx" ON "environment_purges" USING btree ("requested_by");--> statement-breakpoint
CREATE UNIQUE INDEX "environment_purges_running_unique" ON "environment_purges" USING btree ("project","environment") WHERE "environment_purges"."date_confirmed" IS NOT NULL AND "environment_purges"."date_completed" IS NULL;--> statement-breakpoint
CREATE INDEX "environment_purges_running_idx" ON "environment_purges" USING btree ("date_confirmed") WHERE "environment_purges"."date_confirmed" IS NOT NULL AND "environment_purges"."date_completed" IS NULL;--> statement-breakpoint
CREATE INDEX "ingest_failures_project_idx" ON "ingest_failures" USING btree ("project");--> statement-breakpoint
CREATE INDEX "ingest_failures_date_expires_idx" ON "ingest_failures" USING btree ("date_expires");--> statement-breakpoint
CREATE INDEX "invitations_team_idx" ON "invitations" USING btree ("team");--> statement-breakpoint
CREATE INDEX "invitations_email_idx" ON "invitations" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_team_email_unique" ON "invitations" USING btree ("team","email");--> statement-breakpoint
CREATE INDEX "oauth_access_tokens_grant_idx" ON "oauth_access_tokens" USING btree ("grant");--> statement-breakpoint
CREATE INDEX "oauth_grants_user_idx" ON "oauth_grants" USING btree ("user");--> statement-breakpoint
CREATE INDEX "portal_api_keys_portal_idx" ON "portal_api_keys" USING btree ("portal");--> statement-breakpoint
CREATE INDEX "portal_invitations_email_idx" ON "portal_invitations" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_invitations_portal_email_unique" ON "portal_invitations" USING btree ("portal","email");--> statement-breakpoint
CREATE INDEX "portal_members_user_idx" ON "portal_members" USING btree ("user");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_members_portal_user_unique" ON "portal_members" USING btree ("portal","user");--> statement-breakpoint
CREATE INDEX "portal_projects_project_idx" ON "portal_projects" USING btree ("project");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_projects_portal_project_unique" ON "portal_projects" USING btree ("portal","project");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_projects_portal_slug_unique" ON "portal_projects" USING btree ("portal","slug");--> statement-breakpoint
CREATE INDEX "portal_views_portal_idx" ON "portal_views" USING btree ("portal");--> statement-breakpoint
CREATE INDEX "portal_views_owner_idx" ON "portal_views" USING btree ("owner");--> statement-breakpoint
CREATE INDEX "portal_views_record_set_idx" ON "portal_views" USING btree ("record_set");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_team_slug_unique" ON "portals" USING btree ("team","slug");--> statement-breakpoint
CREATE INDEX "project_exception_log_project_date_idx" ON "project_exception_log" USING btree ("project","date");--> statement-breakpoint
CREATE UNIQUE INDEX "project_lookup_urls_lookup_environment_unique" ON "project_lookup_urls" USING btree ("lookup","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "project_lookups_project_key_unique" ON "project_lookups" USING btree ("project","metadata_key");--> statement-breakpoint
CREATE INDEX "project_lookups_created_by_idx" ON "project_lookups" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "project_trace_summaries_project_date_idx" ON "project_trace_summaries" USING btree ("project","portal","date");--> statement-breakpoint
CREATE UNIQUE INDEX "project_team_name_unique" ON "projects" USING btree ("team","name");--> statement-breakpoint
CREATE UNIQUE INDEX "project_team_slug_unique" ON "projects" USING btree ("team","slug");--> statement-breakpoint
CREATE INDEX "queue_messages_queue_visible_at_idx" ON "queue_messages" USING btree ("queue","visible_at");--> statement-breakpoint
CREATE INDEX "record_set_versions_created_by_idx" ON "record_set_versions" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "record_sets_project_name_unique" ON "record_sets" USING btree ("project","name") WHERE "record_sets"."date_deleted" IS NULL;--> statement-breakpoint
CREATE INDEX "record_sets_created_by_idx" ON "record_sets" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "report_deliveries_unique" ON "report_deliveries" USING btree ("report","email");--> statement-breakpoint
CREATE INDEX "report_deliveries_pending_idx" ON "report_deliveries" USING btree ("date_created") WHERE "report_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "report_files_report_idx" ON "report_files" USING btree ("report");--> statement-breakpoint
CREATE INDEX "report_files_sha256_idx" ON "report_files" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "report_template_portals_portal_idx" ON "report_template_portals" USING btree ("portal");--> statement-breakpoint
CREATE INDEX "report_templates_project_idx" ON "report_templates" USING btree ("project");--> statement-breakpoint
CREATE INDEX "report_templates_portal_idx" ON "report_templates" USING btree ("portal");--> statement-breakpoint
CREATE INDEX "reports_project_date_idx" ON "reports" USING btree ("project","date_created");--> statement-breakpoint
CREATE INDEX "reports_template_period_idx" ON "reports" USING btree ("template","period_start");--> statement-breakpoint
CREATE INDEX "reports_portal_date_idx" ON "reports" USING btree ("portal","date_created");--> statement-breakpoint
CREATE INDEX "reports_date_expires_idx" ON "reports" USING btree ("date_expires");--> statement-breakpoint
CREATE INDEX "reports_pending_idx" ON "reports" USING btree ("date_created") WHERE "reports"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "reports_pdf_hash_unique" ON "reports" USING btree ("pdf_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "reports_scheduled_period_unique" ON "reports" USING btree ("template","period_start",coalesce("portal", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "reports"."scheduled";--> statement-breakpoint
CREATE INDEX "reports_pending_kind_idx" ON "reports" USING btree ("kind","date_created") WHERE "reports"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "reports_record_sets_idx" ON "reports" USING gin ("record_sets");--> statement-breakpoint
CREATE INDEX "sandbox_spans_trace_idx" ON "sandbox_spans" USING btree ("trace");--> statement-breakpoint
CREATE INDEX "sandbox_traces_project_date_idx" ON "sandbox_traces" USING btree ("project","date_created");--> statement-breakpoint
CREATE INDEX "sandbox_traces_metadata_idx" ON "sandbox_traces" USING gin ("metadata" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "sandbox_traces_environment_idx" ON "sandbox_traces" USING btree ("environment");--> statement-breakpoint
CREATE INDEX "sandbox_traces_date_expires_idx" ON "sandbox_traces" USING btree ("date_expires");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user");--> statement-breakpoint
CREATE INDEX "spans_trace_idx" ON "spans" USING btree ("trace");--> statement-breakpoint
CREATE INDEX "spans_public_trace_idx" ON "spans" USING btree ("trace") WHERE public = true;--> statement-breakpoint
CREATE INDEX "spans_trace_alerts_idx" ON "spans" USING btree ("trace") WHERE alerts is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "team_member_unique" ON "team_members" USING btree ("team","user");--> statement-breakpoint
CREATE INDEX "trace_archive_project_date_idx" ON "trace_archive" USING btree ("project","date");--> statement-breakpoint
CREATE INDEX "trace_archive_date_expires_idx" ON "trace_archive" USING btree ("date_expires");--> statement-breakpoint
CREATE INDEX "trace_archive_object_key_idx" ON "trace_archive" USING btree ("object_key");--> statement-breakpoint
CREATE INDEX "trace_records_newest_idx" ON "trace_records" USING btree ("project","record_set","date_created" DESC NULLS LAST,"trace" DESC NULLS LAST,"child_order");--> statement-breakpoint
CREATE INDEX "trace_records_trace_idx" ON "trace_records" USING btree ("trace");--> statement-breakpoint
CREATE INDEX "trace_records_name_idx" ON "trace_records" USING btree ("record_set","name");--> statement-breakpoint
CREATE INDEX "trace_records_metadata_idx" ON "trace_records" USING gin ("metadata" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "traces_project_date_idx" ON "traces" USING btree ("project","date_created");--> statement-breakpoint
CREATE INDEX "traces_metadata_idx" ON "traces" USING gin ("metadata" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "traces_environment_idx" ON "traces" USING btree ("environment");--> statement-breakpoint
CREATE INDEX "traces_date_expires_idx" ON "traces" USING btree ("date_expires");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_records_team_period_idx" ON "usage_records" USING btree ("team","period_start");--> statement-breakpoint
CREATE INDEX "usage_records_team_idx" ON "usage_records" USING btree ("team");--> statement-breakpoint
CREATE INDEX "users_email_lower_idx" ON "users" USING btree (lower("email"));