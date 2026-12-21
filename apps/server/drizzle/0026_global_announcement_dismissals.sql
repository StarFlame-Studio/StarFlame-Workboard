-- 全局公告/通知关闭记录：设备/用户点击关闭后不再在本人看板展示
CREATE TABLE `global_announcement_dismissals` (
  `announcement_id` char(26) NOT NULL,
  `actor_key` varchar(64) NOT NULL,
  `dismissed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT `global_announcement_dismissals_announcement_id` FOREIGN KEY (`announcement_id`) REFERENCES `global_announcements` (`id`) ON DELETE CASCADE,
  CONSTRAINT `global_announcement_dismissals_announcement_id_actor_key` PRIMARY KEY (`announcement_id`,`actor_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
--> statement-breakpoint
CREATE INDEX `idx_global_announcement_dismissals_actor` ON `global_announcement_dismissals` (`actor_key`);
