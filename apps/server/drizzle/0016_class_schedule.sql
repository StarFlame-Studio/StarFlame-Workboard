UPDATE classes c
JOIN system_settings s ON s.skey = 'board.schedule'
SET c.settings = JSON_MERGE_PATCH(COALESCE(c.settings, JSON_OBJECT()), s.value)
WHERE JSON_EXTRACT(c.settings, '$."schedule.weekly"') IS NULL;
--> statement-breakpoint
UPDATE devices
SET settings = JSON_REMOVE(settings, '$."schedule.weekly"', '$."schedule.periods"', '$."schedule.bellOffset"', '$."update.pauseDuringClass"')
WHERE settings IS NOT NULL;
--> statement-breakpoint
DELETE FROM system_settings WHERE skey = 'board.schedule';
