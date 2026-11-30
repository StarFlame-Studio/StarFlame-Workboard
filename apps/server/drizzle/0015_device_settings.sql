-- 基础设置改为「按设备」同步：devices 增加 settings 列。
-- 旧版把基础设置存在 classes.settings，这里把已有班级配置复制给该班的一体机设备，避免升级后丢配置。
-- 作息（schedule.*）与 update.pauseDuringClass 改为全局同步，复制时剔除；读取时也会忽略设备里的作息键。
ALTER TABLE `devices` ADD COLUMN `settings` json NULL;
--> statement-breakpoint
UPDATE `devices` `d`
JOIN `classes` `c` ON `d`.`class_id` = `c`.`id`
SET `d`.`settings` = JSON_REMOVE(
  `c`.`settings`,
  '$."schedule.weekly"',
  '$."schedule.periods"',
  '$."schedule.bellOffset"',
  '$."update.pauseDuringClass"'
)
WHERE `d`.`role` = 'terminal'
  AND `d`.`settings` IS NULL
  AND `c`.`settings` IS NOT NULL;
