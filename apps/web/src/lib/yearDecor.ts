// 每次加载随机选择起点，每三个可见卡片装饰一个。余下的一两张按同一规则抽取。
const offset = Math.floor(Math.random() * 3)
export function yearDecorKeys(keys: string[]) {
  return new Set(keys.filter((_, i) => i % 3 === offset))
}
