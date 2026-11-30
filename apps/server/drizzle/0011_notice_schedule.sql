ALTER TABLE `notices` ADD COLUMN `status` enum('scheduled','sent') NOT NULL DEFAULT 'sent';--> statement-breakpoint
CREATE INDEX `idx_notices_status` ON `notices` (`status`,`publish_at`);
