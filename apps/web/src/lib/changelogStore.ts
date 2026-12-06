/**
 * 更新日志的运行时视图：共享层的默认内容 + 后台上传的覆盖层。
 *
 * 拉取策略：页面启动后异步拉一次 `/public/release-notes`，成功后写 localStorage 缓存；
 * 拉不到（离线 / 本地数据模式 / 服务端还没升级）就继续用默认内容，不报错、不阻塞渲染。
 * 因为覆盖层只存「被改过的字段」，所以后台改了某版本的标题后，下一个版本发版时
 * 共享层里新增的条目依然会自动出现，不需要后台同步维护。
 */
import { computed, ref } from 'vue'
import {
  CHANGELOG,
  applyReleaseNoteOverride,
  isReleaseNoteDownloadEnabled,
  type ChangelogEntry,
  type ReleaseNoteOverride,
} from '@starflame/shared'
import { apiBase } from './api'
import { isManualLocalPreferred } from './dataModePreference'

const CACHE_KEY = 'sf.releaseNotes.cache.v1'

function readCache(): Record<string, ReleaseNoteOverride> {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as { overrides?: Record<string, ReleaseNoteOverride> }
    return parsed?.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {}
  } catch {
    return {}
  }
}

const overrides = ref<Record<string, ReleaseNoteOverride>>(readCache())
let inflight: Promise<void> | null = null

/** 合并后的版本列表（从新到旧，顺序与共享层一致） */
export const changelogEntries = computed<ChangelogEntry[]>(() =>
  CHANGELOG.map((entry) => applyReleaseNoteOverride(entry, overrides.value[entry.version])),
)

export function findChangelogEntry(version: string): ChangelogEntry | undefined {
  return changelogEntries.value.find((entry) => entry.version === version)
}

/** 该版本是否开放下载（后台开关优先，未设置时沿用 desktop 标记） */
export function isDownloadEnabled(entry: ChangelogEntry): boolean {
  return isReleaseNoteDownloadEnabled(entry)
}

export function hasReleaseNoteOverride(version: string): boolean {
  return Boolean(overrides.value[version])
}

export async function loadReleaseNotes(force = false): Promise<void> {
  if (inflight && !force) return inflight
  if (isManualLocalPreferred()) return
  inflight = (async () => {
    try {
      const response = await fetch(apiBase + '/public/release-notes')
      if (!response.ok) return
      const payload = (await response.json()) as { data?: { overrides?: Record<string, ReleaseNoteOverride> } }
      const next = payload?.data?.overrides
      if (!next || typeof next !== 'object') return
      overrides.value = next
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ overrides: next }))
      } catch {
        /* 缓存写不进去也不影响本次展示 */
      }
    } catch {
      /* 离线或服务端不可用：继续用默认内容 */
    } finally {
      inflight = null
    }
  })()
  return inflight
}
