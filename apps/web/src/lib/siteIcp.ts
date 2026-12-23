const ICP_RECORD_YANHUOYIYOU = '粤ICP备2026147155号-2'
const ICP_RECORD_STARFLAME = '赣ICP备2026027627号-2'

const hostname = typeof window === 'undefined' ? '' : window.location.hostname

/** yanhuoyiyou 域名使用原备案号，其余站点（starflameleap.com、桌面端本地页面）使用新备案号。 */
export const currentIcpRecord =
  hostname === 'yanhuoyiyou.cn' || hostname.endsWith('.yanhuoyiyou.cn')
    ? ICP_RECORD_YANHUOYIYOU
    : ICP_RECORD_STARFLAME
