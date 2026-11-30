CREATE TABLE `notice_replies` (
	`id` char(26) NOT NULL,
	`notice_id` char(26) NOT NULL,
	`device_id` char(26),
	`author_name` varchar(32),
	`content` varchar(200) NOT NULL,
	`created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `notice_replies_id` PRIMARY KEY(`id`),
	CONSTRAINT `notice_replies_notice_id_notices_id_fk` FOREIGN KEY (`notice_id`) REFERENCES `notices`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `notice_replies_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX `idx_notice_replies_notice` ON `notice_replies` (`notice_id`,`created_at`);