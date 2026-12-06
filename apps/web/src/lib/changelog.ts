/**
 * 版本更新日志：网页端展示用的入口。
 *
 * 数据与展示规则已经搬到 `@starflame/shared`（后台也要读同一份版本列表），
 * 这里保留薄薄一层再导出，避免几十个组件一起改 import。
 * 带「后台覆盖」的合并结果请看 `@/lib/changelogStore`。
 */
export type {
  ChangelogArea,
  ChangelogAreaKey,
  ChangelogCategory,
  ChangelogEntry,
  ChangelogItem,
} from '@starflame/shared'
export {
  CHANGELOG,
  PENDING_CHANGELOG,
  autoImportance,
  changelogAreas,
  changelogItemCount,
  compareVersion,
  findChangelog,
} from '@starflame/shared'
