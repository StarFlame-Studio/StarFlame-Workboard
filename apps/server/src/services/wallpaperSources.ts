import { eq } from 'drizzle-orm'
import { db } from '../db/index.js'
import { systemSettings } from '../db/schema.js'

/**
 * 内置「在线随机壁纸」图源。
 * 图源列表存在 system_settings（skey='wallpaper.sources'），由超级管理员在后台增删改与启用/停用；
 * 首次没有记录时回退到下面这份与前端历史一致的默认值，避免升级后老 token 全部失效。
 */
export interface WallpaperSource {
  id: string
  name: string
  description: string
  url: string
  enabled: boolean
  sort: number
}

const SKEY = 'wallpaper.sources'

export const DEFAULT_WALLPAPER_SOURCES: WallpaperSource[] = [
  { id: 'scenery', name: '随机风景', description: 'imgapi.cn · 随机风景摄影', url: 'https://imgapi.cn/api.php?zd=zhutu&fl=fengjing', enabled: true, sort: 10 },
  { id: 'all', name: '随机综合', description: 'imgapi.cn · 随机高清图片', url: 'https://imgapi.cn/api.php?zd=zhutu&fl=suiji', enabled: true, sort: 20 },
  { id: 'anime-loliapi', name: '二次元', description: 'loliapi.com · 随机动漫壁纸', url: 'https://www.loliapi.com/acg/pc', enabled: true, sort: 30 },
  { id: 'anime-mwm', name: '动漫壁纸', description: 'mwm.moe · 随机动漫壁纸', url: 'https://t.mwm.moe/pc', enabled: true, sort: 40 },
  { id: 'anime-dmoe', name: '动漫图集', description: 'dmoe.cc · 随机动漫图片', url: 'https://www.dmoe.cc/random.php', enabled: true, sort: 50 },
]

function clampText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 校验并规整一份图源列表：丢弃缺字段、非 http(s)、id 重复的条目。 */
export function sanitizeWallpaperSources(raw: unknown): WallpaperSource[] {
  if (!Array.isArray(raw)) return DEFAULT_WALLPAPER_SOURCES.map((item) => ({ ...item }))
  const seen = new Set<string>()
  const list: WallpaperSource[] = []
  raw.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const obj = entry as Record<string, unknown>
    const id = clampText(obj.id, 64)
    const name = clampText(obj.name, 40)
    const url = clampText(obj.url, 500)
    if (!id || !name || !url || seen.has(id) || !/^https?:\/\//i.test(url)) return
    seen.add(id)
    list.push({
      id,
      name,
      description: clampText(obj.description, 120),
      url,
      enabled: obj.enabled !== false,
      sort: typeof obj.sort === 'number' && Number.isFinite(obj.sort) ? obj.sort : index * 10,
    })
  })
  return list.sort((a, b) => a.sort - b.sort)
}

export async function readWallpaperSources(): Promise<WallpaperSource[]> {
  const rows = await db.select().from(systemSettings).where(eq(systemSettings.skey, SKEY)).limit(1)
  if (!rows.length) return DEFAULT_WALLPAPER_SOURCES.map((item) => ({ ...item }))
  return sanitizeWallpaperSources(rows[0]?.value)
}

/** 仅返回启用中的图源，供网页端公开读取。 */
export async function readEnabledWallpaperSources(): Promise<WallpaperSource[]> {
  const all = await readWallpaperSources()
  return all.filter((item) => item.enabled)
}

export async function saveWallpaperSources(list: WallpaperSource[]): Promise<WallpaperSource[]> {
  const normalized = sanitizeWallpaperSources(list)
  await db
    .insert(systemSettings)
    .values({ skey: SKEY, value: normalized as never })
    .onDuplicateKeyUpdate({ set: { value: normalized as never } })
  return normalized
}
