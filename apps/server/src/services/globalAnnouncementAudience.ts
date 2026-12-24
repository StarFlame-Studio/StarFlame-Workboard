import type { GlobalAnnouncementAudience, ClassInfo } from '@starflame/shared'

/** 规范化发送范围，去掉重复项；兼容旧数据中的 null（视为全部班级） */
export function normalizeGlobalAnnouncementAudience(
  audience: GlobalAnnouncementAudience | null | undefined,
): GlobalAnnouncementAudience {
  if (!audience || audience.mode === 'all') return { mode: 'all' }
  if (audience.mode === 'school') {
    return { mode: 'school', schools: [...new Set(audience.schools.map((item) => item.trim()))] }
  }
  if (audience.mode === 'grade') {
    const seen = new Set<string>()
    const grades: { school: string; grade: string }[] = []
    for (const item of audience.grades) {
      const school = item.school.trim()
      const grade = item.grade.trim()
      const key = school + '\u0000' + grade
      if (seen.has(key)) continue
      seen.add(key)
      grades.push({ school, grade })
    }
    return { mode: 'grade', grades }
  }
  return { mode: 'class', classIds: [...new Set(audience.classIds.map((item) => item.trim()))] }
}

/** 判断某班级的大屏是否应该展示这条全局公告 */
export function matchesGlobalAnnouncementAudience(
  audience: GlobalAnnouncementAudience | null | undefined,
  classInfo: Pick<ClassInfo, 'id' | 'school' | 'grade'>,
): boolean {
  if (!audience || audience.mode === 'all') return true
  if (audience.mode === 'school') {
    return Boolean(classInfo.school) && audience.schools.includes(classInfo.school as string)
  }
  if (audience.mode === 'grade') {
    if (!classInfo.school || !classInfo.grade) return false
    return audience.grades.some(
      (item) => item.school === classInfo.school && item.grade === classInfo.grade,
    )
  }
  return audience.classIds.includes(classInfo.id)
}
