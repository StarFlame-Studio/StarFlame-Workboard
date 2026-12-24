-- 全局公告/通知发送范围（学校 / 学校-年级 / 班级）；为空表示全部班级
ALTER TABLE `global_announcements` ADD COLUMN `audience` json;
