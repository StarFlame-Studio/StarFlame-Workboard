-- 反馈可附带前端诊断日志（用户勾选后提交）
ALTER TABLE `feedback`
  ADD COLUMN `logs` text NULL COMMENT '前端诊断日志（纯文本，最长 40k）' AFTER `app_version`;
