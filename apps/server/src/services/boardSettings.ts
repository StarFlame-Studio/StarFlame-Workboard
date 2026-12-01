import { eq } from 'drizzle-orm'
import {
  DEFAULT_SCHEDULE_SETTINGS,
  SCHEDULE_SETTING_KEYS,
  withoutScheduleSettings,
} from '@starflame/shared'
import { db } from '../db/index.js'
import { classes } from '../db/schema.js'

/**
 * 读取某个班级的作息安排：以默认值为底稿，叠加 classes.settings 里的覆盖值。
 * 作息按班级同步——同一班级的所有设备共享，不同班级互不影响。
 */
export async function getClassSchedule(classId: string): Promise<Record<string, unknown>> {
  const rows = await db
    .select({ settings: classes.settings })
    .from(classes)
    .where(eq(classes.id, classId))
    .limit(1)
  const saved = pickScheduleSettings((rows[0]?.settings as Record<string, unknown> | null) ?? {})
  return { ...DEFAULT_SCHEDULE_SETTINGS, ...saved }
}

/** 只保留作息键的补丁 */
export function pickScheduleSettings(patch: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (SCHEDULE_SETTING_KEYS.includes(key)) out[key] = value
  }
  return out
}

/**
 * 保存某个班级的作息安排（合并写回 classes.settings），返回合并后的完整作息对象。
 * 班级不存在时返回 null，由调用方决定如何报错。
 */
export async function saveClassSchedule(
  classId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const rows = await db
    .select({ settings: classes.settings })
    .from(classes)
    .where(eq(classes.id, classId))
    .limit(1)
  if (!rows.length) return null
  const current = (rows[0].settings as Record<string, unknown> | null) ?? {}
  const nextSettings = { ...current, ...pickScheduleSettings(patch) }
  await db.update(classes).set({ settings: nextSettings as never }).where(eq(classes.id, classId))
  return { ...DEFAULT_SCHEDULE_SETTINGS, ...pickScheduleSettings(nextSettings) }
}

export { withoutScheduleSettings }
