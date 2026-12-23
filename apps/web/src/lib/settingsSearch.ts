/**
 * 设置项搜索索引。
 *
 * 设置页顶部原来只过滤「分类」（主题、显示、科目…），想改某一项时得先猜到它在哪个分类里。
 * 这里把每一项设置都登记成一条可搜索记录：标题、说明、**键名**（如 notification.volume）都参与匹配，
 * 搜到后直接跳到对应分类并高亮那一行。
 *
 * 数据来源以 SETTING_DEFS 为准（标题/说明随定义自动更新，不用手工维护），
 * 只有少数「写在卡片里、没进 SETTING_DEFS」的键在 EXTRA_SETTINGS 里补齐。
 */
import { SETTING_DEFS } from './settingDefs'

export interface SearchableSetting {
  /** 设置键名，同时用于跳转后定位 DOM（data-setting-key） */
  key: string
  title: string
  desc: string
  icon: string
  /** 所属设置页（SettingsPage 的 activeTab 值） */
  tab: string
}

/** 按前缀推断所属设置页；找不到的走 fallback */
const TAB_BY_PREFIX: Array<[string, string]> = [
  ['theme.', 'theme'],
  ['liquid.', 'theme'],
  ['background.', 'theme'],
  ['edit.', 'edit'],
  ['display.', 'display'],
  ['timeCard.', 'display'],
  ['pwa.', 'display'],
  ['schedule.', 'schedule'],
  ['update.', 'schedule'],
  ['notification.', 'notification'],
  ['hitokoto.', 'hitokoto'],
  ['randomPicker.', 'randomPicker'],
  ['timeSync.', 'timeSync'],
  ['server.', 'server'],
  ['floating.', 'floating'],
  ['weather.', 'weather'],
]

/** 前缀推断不合适的键，单独指定 */
const TAB_BY_KEY: Record<string, string> = {
  'server.provider': 'server',
}

function tabOf(key: string): string {
  const explicit = TAB_BY_KEY[key]
  if (explicit) return explicit
  const hit = TAB_BY_PREFIX.find(([prefix]) => key.startsWith(prefix))
  return hit ? hit[1] : 'display'
}

/** SETTING_DEFS 里没有、但页面上确实存在的设置项 */
const EXTRA_SETTINGS: SearchableSetting[] = [
  {
    key: 'notification.sound',
    title: '通知提示音',
    desc: '收到通知时播放的声音音色，可选铃声、提示音或自定义音色',
    icon: 'mdi-music-note',
    tab: 'notification',
  },
  {
    key: 'weather.location',
    title: '天气地区',
    desc: '看板天气的地区：优先自动定位，失败时回退默认城市，也可以手动搜索并保存',
    icon: 'mdi-map-marker',
    tab: 'weather',
  },
  {
    key: 'floating.enabled',
    title: '桌面悬浮球',
    desc: '开启后屏幕边缘常驻星焰图标，点一下展开菜单；桌面端专用',
    icon: 'mdi-dots-horizontal-circle-outline',
    tab: 'floating',
  },
  {
    key: 'floating.items',
    title: '悬浮球菜单功能',
    desc: '悬浮球展开后显示的功能：作业看板、布置作业、随机点名、计时器、秒表',
    icon: 'mdi-format-list-checks',
    tab: 'floating',
  },
  {
    key: 'floating.corner',
    title: '计时器/秒表最小化位置',
    desc: '计时器或秒表最小化后停靠在屏幕的哪个角落',
    icon: 'mdi-dock-bottom',
    tab: 'floating',
  },
  {
    key: 'server.node',
    title: '接口节点',
    desc: '自动测速选择节点，或固定使用节点 1 / 节点 2，可重新测速',
    icon: 'mdi-sitemap',
    tab: 'server',
  },
]

/**
 * 口语别名：用户常说的词和设置项标题并不一致（说「课铃」而不是「时间偏移」，
 * 说「弹窗」而不是「通知展示方式」），这里补一层映射，搜口语词也能命中。
 */
const ALIASES: Record<string, string[]> = {
  'schedule.weekly': ['作息', '上课时间', '放学时间', '上学时间'],
  'schedule.periods': ['课程表', '节次', '上课时间', '每节课'],
  'schedule.bellOffset': ['课铃', '打铃', '铃声偏移', '提前响铃'],
  'schedule.bellOffsetAutoEnabled': ['课铃', '自动偏移', '每天自动'],
  'schedule.bellOffsetAutoStep': ['课铃', '增量', '每天累加'],
  'timeCard.rotate': ['轮换', '右侧', '时间卡片', '倒计时', '倒数日', '天气', '空'],
  'update.pauseDuringClass': ['静默', '上课暂停', '不刷新'],
  'notification.enabled': ['提示音', '铃声', '声音'],
  'notification.volume': ['铃声', '声音大小'],
  'notification.sound': ['铃声', '音色'],
  'notification.singleSound': ['铃声', '普通通知'],
  'notification.urgentSound': ['紧急', '警报', '紧急通知'],
  'notification.displayModes': ['弹窗', '整屏', '展示方式', '全屏'],
  'notification.popupPosition': ['弹窗', '位置'],
  'notification.speakEnabled': ['朗读', '语音播报', '念出来'],
  'notification.speakVoice': ['朗读', '音色', '声音'],
  'notification.speakVolume': ['朗读', '音量'],
  'notification.speakDuckVolume': ['朗读', '系统音量', '自动调音量'],
  'theme.card': ['玻璃', '材质', '液态', '磨砂', '卡片外观'],
  'background.enabled': ['壁纸', '背景图', '背景', '视频', '动态壁纸', '上传视频'],
  'display.showExamScheduleButton': ['考试', '考试看板'],
  'display.showAttendance': ['出勤', '考勤'],
  'display.lateStudentsArePresent': ['迟到', '出勤', '考勤'],
  'randomPicker.excludeLate': ['迟到', '排除'],
  'randomPicker.excludeAbsent': ['缺勤', '排除'],
  'weather.location': ['城市', '地区', '定位', '天气城市'],
  'floating.enabled': ['悬浮球', '浮球', '小球', '圆球', '桌面球'],
  'floating.items': ['悬浮球', '菜单', '功能项'],
  'floating.corner': ['悬浮球', '计时器', '秒表', '停靠', '角落', '最小化'],
  'server.node': ['节点', '线路', '测速', '接口节点', '节点 1', '节点 2'],
}

/** 全量可搜索设置项：SETTING_DEFS 在前，补充项只在键名不重复时追加 */
export const SEARCHABLE_SETTINGS: SearchableSetting[] = (() => {
  const list: SearchableSetting[] = SETTING_DEFS.map((def) => ({
    key: def.key,
    title: def.title,
    desc: def.desc ?? '',
    icon: def.icon,
    tab: tabOf(def.key),
  }))
  const known = new Set(list.map((item) => item.key))
  for (const extra of EXTRA_SETTINGS) {
    if (!known.has(extra.key)) list.push(extra)
  }
  return list
})()

/** 统一成小写、去掉空格与分隔符，便于「notification.volume」和「音量」都能命中 */
function normalize(text: string): string {
  return text.toLowerCase().replace(/[\s._-]+/g, '')
}

/**
 * 按关键词搜索设置项。
 * 命中优先级：标题/键名完全一致 > 标题前缀 > 标题包含 > 键名包含 > 分类名 > 说明包含。
 *
 * @param query 用户输入
 * @param tabTitle 把 tab 值翻译成分类标题（用于显示与按分类名匹配）
 */
export function searchSettings(query: string, tabTitle?: (tab: string) => string): SearchableSetting[] {
  const q = normalize(query)
  if (!q) return []
  const scored: Array<{ item: SearchableSetting; score: number }> = []
  for (const item of SEARCHABLE_SETTINGS) {
    const title = normalize(item.title)
    const key = normalize(item.key)
    const desc = normalize(item.desc)
    const tabName = normalize(tabTitle ? tabTitle(item.tab) : '')
    const alias = normalize((ALIASES[item.key] ?? []).join(' '))
    let score = 0
    if (title === q || key === q) score = 100
    else if (title.startsWith(q)) score = 85
    else if (title.includes(q)) score = 70
    else if (key.includes(q)) score = 60
    else if (alias.includes(q)) score = 55
    else if (tabName && tabName.startsWith(q)) score = 40
    else if (desc.includes(q)) score = 25
    if (score > 0) scored.push({ item, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, 'zh-Hans-CN'))
    .map((entry) => entry.item)
}
