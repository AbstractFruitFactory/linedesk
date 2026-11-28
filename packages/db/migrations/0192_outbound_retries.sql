CREATE TABLE "outbound_retries" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"dial" jsonb,
	"delays" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"room" text NOT NULL,
	"state" text DEFAULT 'calling' NOT NULL,
	"next_at" timestamp with time zone,
	"refusal" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "retry_chain_id" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "retry_attempt" integer;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "retry_state" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "retry_next_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "outbound_retries_room" ON "outbound_retries" USING btree ("room");