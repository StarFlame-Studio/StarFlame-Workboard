import { inject, provide, watch, type InjectionKey, type Ref } from 'vue'

// 每次加载随机选择起点，每三个可见卡片装饰一个。余下的一两张按同一规则抽取。
const offset = Math.floor(Math.random() * 3)
export function yearDecorKeys(keys: string[]) {
  return new Set(keys.filter((_, i) => i % 3 === offset))
}

const drawSheep: InjectionKey<() => boolean> = Symbol('settingsSheep')

// 各分类的通用卡片可能嵌在不同组件里。按挂载顺序每三张抽一张，切换分类重新分组。
export function provideSettingsSheep(activeTab: Ref<string>) {
  let index = 0
  let selected = 0
  watch(activeTab, () => { index = 0 }, { flush: 'sync' })
  provide(drawSheep, () => {
    const position = index++ % 3
    if (position === 0) selected = Math.floor(Math.random() * 3)
    return position === selected
  })
}

export function useSettingsSheep() {
  return inject(drawSheep, () => Math.random() < 1 / 3)()
}
