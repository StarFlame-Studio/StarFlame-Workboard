-- 投票墙支持班级提交建议：记录来源与提交者，便于后台审核上架
ALTER TABLE feature_ideas
  ADD COLUMN source ENUM('admin','app') NOT NULL DEFAULT 'admin' AFTER visible,
  ADD COLUMN submitter_name VARCHAR(64) NULL AFTER source,
  ADD COLUMN submitter_device_id CHAR(26) NULL AFTER submitter_name,
  ADD COLUMN submitter_user_id CHAR(26) NULL AFTER submitter_device_id;
--> statement-breakpoint
CREATE INDEX idx_feature_ideas_source ON feature_ideas (source, visible, created_at);
