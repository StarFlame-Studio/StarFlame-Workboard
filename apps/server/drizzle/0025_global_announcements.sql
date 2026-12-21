-- 全局公告/通知：超级管理员发布，展示在所有看板的卡片与通知上方
CREATE TABLE `global_announcements` (
  `id` char(26) NOT NULL,
  `title` varchar(64) NOT NULL DEFAULT '',
  `content` text NOT NULL,
  `type` enum('announcement','notification') NOT NULL DEFAULT 'announcement',
  `publish_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expire_at` datetime(3),
  `created_by` char(26),
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT `global_announcements_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
--> statement-breakpoint
CREATE INDEX `idx_global_announcements_publish` ON `global_announcements` (`publish_at`,`expire_at`);
