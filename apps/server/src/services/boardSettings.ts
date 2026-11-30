import { eq } from 'drizzle-orm'
import {
  DEFAULT_SCHEDULE_SETTINGS,
  SCHEDULE_SETTING_KEYS,
  withoutScheduleSettings,
} from '@starflame/shared'
import { db } from '../db/index.js'
import { systemSettings } from '../db/schema.js'

/** system_settings 里保存全局作息安排的行键 */
export const SCHEDULE_SETTING_SKEY = 'board.schedule'

/**
 * 读取全局作息安排：以默认值为底稿，叠加后台保存的覆盖值。
 * 作息对全部设备共享，因此任何设备读设置时都先铺这份全局值。
 */
export async function getGlobalSchedule(): Promise<Record<string, unknown>> {
  const rows = await db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.skey, SCHEDULE_SETTING_SKEY))
    .limit(1)
  const saved = (rows[0]?.value as Record<string, unknown> | null) ?? {}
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

/** 保存全局作息安排（合并写回 system_settings），返回合并后的完整作息对象 */
export async function saveGlobalSchedule(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const current = await getGlobalSchedule()
  const merged = { ...current, ...pickScheduleSettings(patch) }
  // 仅存差异部分，减少冗余；仍叠加默认值读出
  const stored = withoutDefaults(merged)
  await db
    .insert(systemSettings)
    .values({ skey: SCHEDULE_SETTING_SKEY, value: stored as never })
    .onDuplicateKeyUpdate({ set: { value: stored as never, updatedAt: new Date() } })
  return merged
}

/** 去掉与默认值相同的键，只保留用户改过的 */
function withoutDefaults(settings: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(settings)) {
    if (JSON.stringify(value) !== JSON.stringify(DEFAULT_SCHEDULE_SETTINGS[key])) out[key] = value
  }
  return out
}

export { withoutScheduleSettings }
