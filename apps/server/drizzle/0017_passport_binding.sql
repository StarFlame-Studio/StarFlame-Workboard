ALTER TABLE `users` ADD COLUMN `passport_user_id` varchar(64) NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `uk_users_passport` ON `users` (`passport_user_id`);
