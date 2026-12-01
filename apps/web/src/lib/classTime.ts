/**
 * 判断「现在是否在上课」。
 *
 * 数据来自班级作息：
 * - schedule.periods：每天的上课节次，优先使用；
 * - 某天没配节次时回退到 schedule.weekly 的「上学 → 放学」整段。
 *
 * 用途：朗读通知时决定把系统音量压到 40%（上课）还是 70%（课间/放学后）。
 * 只按分钟比较，跨午休、连堂都按实际节次判断。
 */
import { DAY_KEYS, buildUpdateSchedule } from './updateScheduleSync'

function toMinutes(value: string): number {
  const [hour, minute] = value.split(':')
  return Number(hour) * 60 + Number(minute)
}

/** 当前是否处于上课时段；未配置作息时返回 false（按「下课后」处理） */
export function isClassTimeNow(settings: Record<string, unknown>, now: Date = new Date()): boolean {
  const { periods, weekly } = buildUpdateSchedule(settings)
  // JS 的 getDay()：周日 = 0 … 周六 = 6；DAY_KEYS 以周一开头，需要错位换算
  const key = DAY_KEYS[(now.getDay() + 6) % 7]
  const minutes = now.getHours() * 60 + now.getMinutes()
  const list = periods[key]
  if (list && list.length) {
    return list.some((item) => minutes >= toMinutes(item.start) && minutes < toMinutes(item.end))
  }
  const range = weekly[key]
  if (!range) return false
  return minutes >= toMinutes(range.start) && minutes < toMinutes(range.end)
}
