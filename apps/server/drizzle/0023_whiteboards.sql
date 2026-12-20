-- 手写板云端同步：按班级 + 卡片 key 保存可合并的笔画文档，revision 由服务端做乐观锁
CREATE TABLE `whiteboards` (
  `id` char(26) NOT NULL,
  `class_id` char(26) NOT NULL,
  `card_key` varchar(64) NOT NULL,
  `doc` json NOT NULL,
  `revision` int NOT NULL DEFAULT 1,
  `updated_by` char(26),
  `created_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_whiteboards_class_key` (`class_id`, `card_key`),
  CONSTRAINT `whiteboards_class_id_classes_id_fk` FOREIGN KEY (`class_id`) REFERENCES `classes` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
