-- 设备令牌鉴权热点查询：为 token_hash 增加索引
CREATE INDEX `idx_devices_token_hash` ON `devices` (`token_hash`);
