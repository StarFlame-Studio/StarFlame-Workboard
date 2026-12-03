import { TONE_PRESETS } from './soundPresets'
import { LIQUID_DEFAULTS } from './liquidGlass'
import { TTS_VOICE_OPTIONS, DEFAULT_SPEAK_VOICE } from './ttsVoices'

export type SettingType = 'boolean' | 'number' | 'string' | 'select' | 'json'

export interface SettingDef {
  key: string
  title: string
  desc?: string
  icon: string
  type: SettingType
  default: unknown
  min?: number
  max?: number
  step?: number
  options?: Array<{ title: string; value: unknown }>
  /** 本机设置：只存浏览器本地，不同步云端、不进待同步队列 */
  local?: boolean
}

const num = (key: string, title: string, def: number, min: number, max: number, step: number, icon: string, desc = ''): SettingDef =>
  ({ key, title, desc, icon, type: 'number', default: def, min, max, step })

const bool = (key: string, title: string, def: boolean, icon: string, desc = ''): SettingDef =>
  ({ key, title, desc, icon, type: 'boolean', default: def })

const text = (key: string, title: string, def: string, icon: string, desc = ''): SettingDef =>
  ({ key, title, desc, icon, type: 'string', default: def })

export const SETTING_DEFS: SettingDef[] = [
  // ---- 显示 display.* ----
  { key: 'theme.mode', title: '主题模式', desc: '本机设置，不同步云端（每台设备各自生效）', icon: 'mdi-theme-light-dark', type: 'select', default: 'dark', local: true,
    options: [{ title: '明亮', value: 'light' }, { title: '暗黑', value: 'dark' }] },
  // 卡片主题是「这台设备看起来怎样」，属于本机设置：
  // 不同设备屏幕/显卡差异大，参数同步到云端只会互相覆盖，所以不加进班级设置。
  { key: 'theme.card', title: '卡片主题', desc: '本机设置，不同步云端（每台设备各自生效）', icon: 'mdi-palette-outline', type: 'select', default: 'glass',
    options: [{ title: '默认', value: 'default' }, { title: '磨砂玻璃', value: 'glass' }, { title: '液态玻璃', value: 'liquid' }] },

  // ---- 液态玻璃 liquid.* ----
  // 选中「液态玻璃」后才会在设置页展开。所有参数都直接喂给 components/ui/GlassSurface.vue，
  // 默认值唯一来源是 lib/liquidGlass.ts 的 LIQUID_DEFAULTS。
  num('liquid.distortionScale', '折射强度', LIQUID_DEFAULTS.distortionScale, -400, -40, 10, 'mdi-magnify-scan', '绝对值越大，玻璃把背景推开的幅度越大；位移按卡片短边比例计算，上限 22% 短边'),
  num('liquid.edgeBend', '贴边折射', LIQUID_DEFAULTS.edgeBend, 0, 1, 0.05, 'mdi-border-outside', '只有靠近边框一圈的弯曲强度；0 = 整块均匀放大、不做贴边透镜'),
  num('liquid.displace', '边缘柔化（px）', LIQUID_DEFAULTS.displace, 0, 4, 0.1, 'mdi-blur', '折射结果的模糊量，0 为锐利折射'),
  num('liquid.backgroundOpacity', '霜层不透明度', LIQUID_DEFAULTS.backgroundOpacity, 0, 0.5, 0.02, 'mdi-circle-opacity', '卡片自身的底色，越大越不透'),
  num('liquid.saturation', '折射饱和度', LIQUID_DEFAULTS.saturation, 0.5, 2.5, 0.05, 'mdi-palette-swatch-outline', '透过玻璃的背景颜色浓度'),
  num('liquid.redOffset', '红通道偏移', LIQUID_DEFAULTS.redOffset, -100, 100, 5, 'mdi-border-color', '三色通道各偏移一点会形成色散；默认 0 = 无色散'),
  num('liquid.greenOffset', '绿通道偏移', LIQUID_DEFAULTS.greenOffset, -100, 100, 5, 'mdi-border-color', ''),
  num('liquid.blueOffset', '蓝通道偏移', LIQUID_DEFAULTS.blueOffset, -100, 100, 5, 'mdi-border-color', ''),
  bool('liquid.refraction', '启用边缘折射', LIQUID_DEFAULTS.refraction, 'mdi-pill', '关闭后只剩普通毛玻璃（更省性能）'),
  { key: 'liquid.renderer', title: '渲染方式', desc: '自动：Chromium 走 SVG 折射、其它浏览器退回毛玻璃；WebGL 需要背景图', icon: 'mdi-tune-variant', type: 'select', default: LIQUID_DEFAULTS.renderer,
    options: [{ title: '自动', value: 'auto' }, { title: 'SVG 折射', value: 'svg' }, { title: 'WebGL', value: 'webgl' }] },
  { key: 'liquid.xChannel', title: '水平采样通道', desc: '位移贴图取哪个颜色通道当水平位移（默认 R，与贴图构造对应）', icon: 'mdi-layers-outline', type: 'select', default: LIQUID_DEFAULTS.xChannel,
    options: [{ title: 'R', value: 'R' }, { title: 'G', value: 'G' }, { title: 'B', value: 'B' }] },
  { key: 'liquid.yChannel', title: '垂直采样通道', desc: '位移贴图取哪个颜色通道当垂直位移（默认 G，与贴图构造对应）', icon: 'mdi-layers-outline', type: 'select', default: LIQUID_DEFAULTS.yChannel,
    options: [{ title: 'R', value: 'R' }, { title: 'G', value: 'G' }, { title: 'B', value: 'B' }] },

  bool('timeCard.enabled', '启用时间卡片', true, 'mdi-clock-outline', '大号时钟与日期'),
  { key: 'display.emptySubjectDisplay', title: '空科目的显示方式', desc: '当日无作业的科目如何展示', icon: 'mdi-card-plus-outline', type: 'select', default: 'button',
    options: [{ title: '卡片', value: 'card' }, { title: '按钮', value: 'button' }] },
  bool('display.dynamicSort', '是否启用动态排序', true, 'mdi-sort-variant', '按内容高度自动调整卡片顺序'),
  bool('display.showRandomButton', '是否显示随机点人按钮', true, 'mdi-dice-multiple', '底栏的随机点名按钮'),
  bool('display.showFullscreenButton', '是否显示全屏按钮', true, 'mdi-fullscreen', '底栏的全屏切换按钮'),
  bool('display.cardHoverEffect', '是否启用卡片悬浮效果', true, 'mdi-gesture-tap', '鼠标悬停时卡片上浮'),
  bool('display.enhancedTouchMode', '是否启用增强触摸模式', true, 'mdi-gesture-tap-button', '为触摸屏优化点击区域'),
  bool('display.showQuickTools', '是否显示快捷键键盘', true, 'mdi-keyboard-outline', '作业编辑弹窗右侧数字键盘'),
  bool('display.showPasteButtons', '是否显示粘贴按钮', true, 'mdi-content-paste', '作业编辑弹窗的粘贴按钮'),
  bool('display.showListCard', '是否显示列表卡片', true, 'mdi-list-box', '底栏的作业列表入口'),
  bool('display.showAttendance', '是否显示出勤统计', false, 'mdi-account-group', '大屏右侧（作业墙为左栏）的出勤统计卡片'),
  bool('display.showExamScheduleButton', '是否显示考试看板', true, 'mdi-calendar-check', '底栏的考试看板按钮'),
  bool('display.forceDesktopMode', '强制使用一体机UI模式', false, 'mdi-monitor-lock', '小屏也使用桌面布局'),
  bool('display.lateStudentsArePresent', '将迟到人数算入出勤人数', false, 'mdi-clock-alert-outline', '关闭后迟到不计入实到'),
  num('font.size', '字号大小', 28, 12, 72, 1, 'mdi-format-size', '看板正文字号（px）'),

  // ---- 编辑 edit.* ----
  bool('edit.autoSave', '是否启用自动保存', false, 'mdi-content-save-cog-outline', '关闭编辑弹窗时自动保存'),
  bool('edit.blockNonTodayAutoSave', '禁止自动保存非当天数据', true, 'mdi-calendar-lock-outline', '历史数据必须手动确认'),
  bool('edit.confirmNonTodaySave', '保存非当天数据需确认', true, 'mdi-alert-circle-outline', '修改历史作业时弹确认框'),
  bool('edit.refreshBeforeEdit', '编辑前是否自动刷新', true, 'mdi-refresh-auto', '防止覆盖其他设备的修改'),
  bool('edit.blockPastDataEdit', '禁止编辑过往数据', false, 'mdi-calendar-remove-outline', '只能修改当天的作业'),
  text('edit.autoSavePromptText', '自动保存模式提示文本', '内容会自动保存，关闭对话框即生效', 'mdi-message-text-outline', '显示在编辑弹窗副标题'),
  text('edit.manualSavePromptText', '手动保存模式提示文本', '修改后请点击保存', 'mdi-message-outline', '关闭自动保存时显示'),

  // ---- 一言 hitokoto.* ----
  bool('hitokoto.enabled', '启用一言', true, 'mdi-comment-quote', '显示随机语句卡片'),
  num('hitokoto.refreshInterval', '刷新时间（秒，0为不自动刷新）', 600, 0, 3600, 30, 'mdi-timer-refresh-outline', '一言轮换间隔'),
  { key: 'hitokoto.sources', title: '数据源', desc: '可多选，全部不可用时回退内置词库', icon: 'mdi-source-branch', type: 'json', default: ['hitokoto', 'jinrishici', 'zhaoyu', 'builtin'] },
  { key: 'hitokoto.categories', title: '一言分类', desc: '仅“一言 API”生效', icon: 'mdi-tag-multiple-outline', type: 'json', default: [] },
  text('hitokoto.customUrl', '自定义接口地址', '', 'mdi-link-variant', '返回 JSON 或纯文本，需对方允许跨域'),
  text('hitokoto.jinrishiciToken', '今日诗词 Token', '', 'mdi-key-outline', '留空或失效时自动向今日诗词重新申请'),
  text('hitokoto.sensitiveWords', '自定义敏感词', '', 'mdi-shield-alert-outline', '逗号分隔，命中即换源重取'),

  // ---- 通知 notification.* ----
  bool('notification.enabled', '启用通知提示音', true, 'mdi-bell-outline', '收到新通知时播放提示音'),
  num('notification.volume', '提示音音量', 70, 0, 100, 10, 'mdi-volume-high', '单位：%'),
  { key: 'notification.singleSound', title: '单次通知铃声', desc: '普通通知播放一次', icon: 'mdi-music-note', type: 'select', default: 'star',
    options: TONE_PRESETS.map((t) => ({ title: t.title, value: t.id })) },
  { key: 'notification.urgentSound', title: '紧急通知铃声', desc: '紧急通知循环播放', icon: 'mdi-music-note-plus', type: 'select', default: 'alert',
    options: TONE_PRESETS.map((t) => ({ title: t.title, value: t.id })) },
  { key: 'notification.displayModes', title: '桌面通知显示方式', desc: '本机设置，可多选；至少保留一种', icon: 'mdi-monitor-multiple', type: 'json', default: ['popup'], local: true },
  { key: 'notification.popupPosition', title: '悬浮窗位置', desc: '本机设置；同时启用系统通知时不可选右下角', icon: 'mdi-dock-right', type: 'select', default: 'top-right', local: true,
    options: [{ title: '左上', value: 'top-left' }, { title: '右上', value: 'top-right' }, { title: '左下', value: 'bottom-left' }, { title: '右下', value: 'bottom-right' }] },
  bool('notification.speakEnabled', '启用通知朗读', true, 'mdi-account-voice', '老师勾选「朗读」的通知，一体机收到后会自动语音播报'),
  { key: 'notification.speakVoice', title: '朗读音色', desc: '通知朗读使用的音色，默认晓晓（温暖女声）', icon: 'mdi-account-voice', type: 'select', default: DEFAULT_SPEAK_VOICE,
    options: TTS_VOICE_OPTIONS.map((v) => ({ title: v.title + '（' + v.desc + '）', value: v.value })) },
  num('notification.speakVolume', '朗读音量', 80, 0, 100, 10, 'mdi-volume-high', '单位：%，独立于提示音音量'),
  bool('notification.speakDuckVolume', '朗读时自动调整系统音量', true, 'mdi-volume-high', '桌面端朗读通知前把系统音量调到上课 40%、下课后 70%，读完恢复原音量'),

  // ---- 随机点名 randomPicker.* ----
  bool('randomPicker.enabled', '是否启用随机点名功能', true, 'mdi-account-question', '关闭后不显示入口'),
  { key: 'randomPicker.mode', title: '随机点名模式', desc: '姓名模式或学号模式', icon: 'mdi-format-list-bulleted', type: 'select', default: 'name',
    options: [{ title: '姓名模式', value: 'name' }, { title: '学号模式', value: 'number' }] },
  num('randomPicker.minNumber', '学号模式最小值', 1, 1, 99, 1, 'mdi-numeric-1-box', '抽取学号的起始值'),
  num('randomPicker.maxNumber', '学号模式最大值', 60, 1, 200, 1, 'mdi-numeric', '抽取学号的结束值'),
  num('randomPicker.defaultCount', '默认抽取人数', 1, 1, 20, 1, 'mdi-account-multiple', '打开弹窗时的初始人数'),
  bool('randomPicker.animation', '是否启用随机点名动画效果', true, 'mdi-animation-play-outline', '抽选时的滚动动画'),
  bool('randomPicker.excludeAbsent', '排除请假学生', true, 'mdi-account-off-outline', '不抽取请假学生'),
  bool('randomPicker.excludeLate', '排除迟到学生', false, 'mdi-clock-alert-outline', '不抽取迟到学生'),
  bool('randomPicker.excludeExcluded', '排除不参与学生', true, 'mdi-account-cancel-outline', '不抽取不参与学生'),

  // ---- 背景 background.* ----
  bool('background.enabled', '启用自定义背景', false, 'mdi-toggle-switch-outline', '使用图片作为大屏背景'),
  text('background.url', '背景图地址', '', 'mdi-link-variant', '必须是 https 图片地址'),
  text('background.imageData', '本地背景图', '', 'mdi-image-outline', '本地上传的图片（data URL）'),
  num('background.blur', '模糊程度', 10, 0, 40, 1, 'mdi-blur', '单位：px'),
  num('background.opacity', '遮罩不透明度', 30, 0, 90, 5, 'mdi-circle-opacity', '单位：%'),
  { key: 'background.gallery', title: '壁纸图库', desc: '从内置壁纸中单选/多选，可开启每天轮换', icon: 'mdi-image', type: 'json', default: { enabled: false, daily: true, ids: [] } },

  // ---- 作息（对象型，由专属卡片渲染）----
  { key: 'schedule.weekly', title: '每周作息', desc: '各天的上学、走读放学与住宿放学时间', icon: 'mdi-school', type: 'string', default: {
      mon: { start: '08:00', end: '17:30', endBoarding: '21:00' },
      tue: { start: '07:30', end: '17:30', endBoarding: '21:00' },
      wed: { start: '07:30', end: '17:30', endBoarding: '21:00' },
      thu: { start: '07:30', end: '17:30', endBoarding: '21:00' },
      fri: { start: '07:30', end: '17:30', endBoarding: '21:00' },
      sat: null,
      sun: null,
    } },
  { key: 'schedule.periods', title: '每天课程时间段', desc: '各天的上课节次时间；上课时段内暂停桌面端静默更新', icon: 'mdi-timetable', type: 'json', default: {} },
  num('schedule.bellOffset', '时间偏移', 0, -1800, 1800, 0.05, 'mdi-clock-outline', '单位：秒，支持两位小数；正数=提前响铃，负数=延后响铃（只影响放学倒计时）'),
  bool('schedule.bellOffsetAutoEnabled', '自动时间偏移', false, 'mdi-clock-fast', '开启后每天按增量自动调整时间偏移量'),
  num('schedule.bellOffsetAutoStep', '自动时间偏移增量', 0, -60, 60, 0.05, 'mdi-clock-fast', '单位：秒，支持两位小数；每天自动累加到时间偏移上'),
  bool('update.pauseDuringClass', '上课时段暂停静默更新', true, 'mdi-pause-circle-outline', '上课时间不下载、不安装，下课后 5 分钟自动继续；仅桌面端生效'),

  // ---- 时间同步 timeSync.* ----
  { key: 'timeSync.source', title: '时间源', desc: '大屏时钟使用哪个时间源校准', icon: 'mdi-timer-sync-outline', type: 'select', default: 'aliyun',
    options: [
      { title: '默认（阿里云 NTP）', value: 'aliyun' },
      { title: '本地（设备时钟）', value: 'local' },
      { title: '自定义 NTP 服务器', value: 'custom' },
    ] },
  text('timeSync.customHost', '自定义 NTP 服务器', '', 'mdi-server-network', '仅“自定义”时间源生效，填写 NTP 主机名，如 time.windows.com'),
  num('timeSync.intervalMin', '自动同步间隔', 5, 1, 60, 1, 'mdi-timer-sync-outline', '单位：分钟'),

  // ---- 其他 ----
  bool('pwa.hideInstallCard', '隐藏安装提示卡片', false, 'mdi-cellphone-remove', '不再显示 PWA 安装引导'),
  // 首页「卡片主题」介绍卡片：首页可以一键关掉，这里可以重新打开（本机偏好）
  bool('display.showThemeIntroCard', '首页显示卡片主题介绍', true, 'mdi-palette-swatch-outline', '关闭后首页不再显示换主题的提示卡片，可随时在这里重新打开'),
  { key: 'server.provider', title: '数据提供者', desc: '当前数据来源', icon: 'mdi-database', type: 'select', default: 'starflame-api',
    options: [
      { title: '星焰作业板API', value: 'starflame-api' },
      { title: '本地缓存模式（离线可用）', value: 'local-cache' },
    ] },
]

// 主题相关的参数一律本机化：不同设备屏幕/亮度/显卡不同，同一套数值同步过去只会互相覆盖
// - theme.card / liquid.*：卡片材质与液态玻璃参数
// - background.*：壁纸、模糊与遮罩（同一张壁纸同步给所有设备既占带宽也拖慢首屏，故只存本机）
for (const def of SETTING_DEFS) {
  if (
    def.key === 'theme.card'
    || def.key === 'display.showThemeIntroCard'
    || def.key.startsWith('liquid.')
    || def.key.startsWith('background.')
  ) {
    def.local = true
  }
}

export const SETTING_MAP: Record<string, SettingDef> = Object.fromEntries(
  SETTING_DEFS.map((item) => [item.key, item]),
)

export function getDef(key: string): SettingDef | undefined {
  return SETTING_MAP[key]
}

export function getDefault(key: string): unknown {
  return SETTING_MAP[key]?.default
}

/** 按前缀取一组设置 key，保持定义顺序 */
export function keysByPrefix(prefix: string): string[] {
  return SETTING_DEFS.filter((item) => item.key.startsWith(prefix + '.')).map((item) => item.key)
}
