export interface GridItem {
  key: string
  name: string
  type: 'homework' | 'homework-group' | 'time' | 'hitokoto' | 'attendance' | 'exam' | 'timer' | 'stopwatch' | 'countdown'
  content?: string
  order: number
  rowSpan?: number
  examId?: string
  data?: Record<string, number>
  /** 大作业卡里的科目分段（只有 homework-group 使用） */
  blocks?: HomeworkBlock[]
}

/** 大作业卡内部的一个科目分段 */
export interface HomeworkBlock {
  id: string
  name: string
  content: string
}
