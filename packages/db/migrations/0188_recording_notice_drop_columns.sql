-- The second half of 0187 (LIN-819, LIN-825): the recording notice is part of the greeting text, so its old columns go. 0187
-- moved the notices into the greetings but lost its DROP statements when it was written.
ALTER TABLE "assistants" DROP COLUMN IF EXISTS "recording_notice_on";--> statement-breakpoint
ALTER TABLE "assistants" DROP COLUMN IF EXISTS "recording_notice";--> statement-breakpoint
ALTER TABLE "workspace_settings" DROP COLUMN IF EXISTS "recording_notice_on";--> statement-breakpoint
ALTER TABLE "workspace_settings" DROP COLUMN IF EXISTS "recording_notice";
