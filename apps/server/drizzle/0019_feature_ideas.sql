-- 功能投票墙：超级管理员维护的「即将上线」条目 + 班级投票（每班每项一票）
CREATE TABLE IF NOT EXISTS `feature_ideas` (
  `id` char(26) NOT NULL,
  `title` varchar(120) NOT NULL,
  `description` text,
  `type` enum('feature','improvement') NOT NULL DEFAULT 'feature',
  `status` enum('developing','planned','planning') NOT NULL DEFAULT 'planning',
  `target_version` varchar(32),
  `visible` tinyint(1) NOT NULL DEFAULT 1,
  `sort_index` int NOT NULL DEFAULT 0,
  `created_by` char(26),
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_feature_ideas_visible` (`visible`,`sort_index`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `feature_votes` (
  `id` char(26) NOT NULL,
  `idea_id` char(26) NOT NULL,
  `class_id` char(26) NOT NULL,
  `voter_device_id` char(26),
  `voter_user_id` char(26),
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_feature_votes_idea_class` (`idea_id`,`class_id`),
  KEY `idx_feature_votes_idea` (`idea_id`),
  KEY `idx_feature_votes_class` (`class_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
