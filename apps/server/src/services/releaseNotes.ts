/**
 * 版本更新日志的「后台覆盖层」。
 *
 * 默认内容仍然写在 @starflame/shared 的 CHANGELOG 里（跟代码一起走版本控制）；
 * 这里只存被超级管理员改过的部分，放在 system_settings 的 `release.notes` 一行里，
 * 结构是 { overrides: { "1.3.4": ReleaseNoteOverride } }。
 *
 * 这样做的原因：
 *   - 不加新表、不改迁移，覆盖层是纯 JSON；
 *   - 覆盖层按字段合并，某次只改了摘要就不会把详情一起写死，
 *     后续发新版时共享层的新增条目仍然直接生效；
 *   - 后台可以「恢复默认」，删掉该版本的覆盖即可。
 */
import { eq } from 'drizzle-orm'
import { CHANGELOG, type ReleaseNoteOverride } from '@starflame/shared'
import { db } from '../db/index.js'
import { systemSettings } from '../db/schema.js'

const SKEY = 'release.notes'

export interface ReleaseNotesData {
  overrides: Record<string, ReleaseNoteOverride>
}

function parse(raw: unknown): ReleaseNotesData {
  if (!raw || typeof raw !== 'object') return { overrides: {} }
  const overrides = (raw as { overrides?: unknown }).overrides
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return { overrides: {} }
  const out: Record<string, ReleaseNoteOverride> = {}
  for (const [version, value] of Object.entries(overrides as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    out[version] = value as ReleaseNoteOverride
  }
  return { overrides: out }
}

export async function readReleaseNotes(): Promise<ReleaseNotesData> {
  const rows = await db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.skey, SKEY))
    .limit(1)
  return parse(rows[0]?.value)
}

async function writeReleaseNotes(data: ReleaseNotesData): Promise<void> {
  // mysql 的 json 列由驱动自己序列化，这里必须传对象；传字符串会存成「JSON 字符串里的 JSON」
  const value = data as unknown as never
  const existing = await db
    .select({ skey: systemSettings.skey })
    .from(systemSettings)
    .where(eq(systemSettings.skey, SKEY))
    .limit(1)
  if (existing.length > 0) {
    await db.update(systemSettings).set({ value }).where(eq(systemSettings.skey, SKEY))
  } else {
    await db.insert(systemSettings).values({ skey: SKEY, value })
  }
}

/** 共享层里存在的版本号（后台只允许编辑真实存在的版本，避免脏数据） */
export function knownVersions(): string[] {
  return CHANGELOG.map((entry) => entry.version)
}

export function isKnownVersion(version: string): boolean {
  return knownVersions().includes(version)
}

/** 写入/合并某版本的覆盖；patch 里为 undefined 的字段保持不变 */
export async function setReleaseNoteOverride(
  version: string,
  patch: Omit<ReleaseNoteOverride, 'updatedAt' | 'updatedBy'>,
  updatedBy: string,
): Promise<ReleaseNoteOverride> {
  const data = await readReleaseNotes()
  const current = data.overrides[version] ?? {}
  const next: ReleaseNoteOverride = { ...current }

  // 空字符串表示「清空这条覆盖，回到共享层默认值」
  if (patch.title !== undefined) {
    if (patch.title === '') delete next.title
    else next.title = patch.title
  }
  if (patch.summary !== undefined) {
    if (patch.summary === '') delete next.summary
    else next.summary = patch.summary
  }
  if (patch.board !== undefined) next.board = patch.board
  if (patch.admin !== undefined) next.admin = patch.admin
  if (patch.downloadEnabled !== undefined) next.downloadEnabled = patch.downloadEnabled
  next.updatedAt = new Date().toISOString()
  next.updatedBy = updatedBy

  data.overrides[version] = next
  await writeReleaseNotes(data)
  return next
}

/** 去掉某版本的覆盖，回到共享层默认内容 */
export async function clearReleaseNoteOverride(version: string): Promise<void> {
  const data = await readReleaseNotes()
  if (!data.overrides[version]) return
  delete data.overrides[version]
  await writeReleaseNotes(data)
}
