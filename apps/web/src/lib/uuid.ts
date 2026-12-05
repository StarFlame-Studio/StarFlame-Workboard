/**
 * 生成 UUID v4。
 *
 * 为什么不用 `crypto.randomUUID()`：它只在安全上下文（HTTPS / localhost）可用，
 * 手机上通过 http:// 或内嵌 WebView 打开时会直接抛
 * `crypto.randomUUID is not a function`。这里优先用安全的原生实现，
 * 不可用时退回 `crypto.getRandomValues`（非安全上下文也有），再不行用 Math.random 兜底。
 */
export function randomUuid(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined

  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID()
    } catch {
      // 某些旧 WebView 提供了该方法但调用时报错，继续走下面的兜底
    }
  }

  const bytes = new Uint8Array(16)
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    try {
      cryptoApi.getRandomValues(bytes)
    } catch {
      fillFallback(bytes)
    }
  } else {
    fillFallback(bytes)
  }

  // RFC 4122 版本位（v4）与变体位
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex: string[] = []
  for (let i = 0; i < 16; i += 1) hex.push(bytes[i].toString(16).padStart(2, '0'))

  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`
}

function fillFallback(bytes: Uint8Array): void {
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
}
