# 部署说明（starflameleap.com）

当前主域名：

| 站点 | 域名 | 目录 |
| --- | --- | --- |
| 网页端 | https://zy.starflameleap.com/ | /www/wwwroot/starflame-workboard-web |
| 后台 | https://zyadmin.starflameleap.com/ | /www/wwwroot/starflame-workboard-admin |
| API | https://zyapi.starflameleap.com/ | /www/wwwroot/starflame-workboard（pm2 starflame-workboard-api，:3002） |

旧域名 `zy.yanhuoyiyou.cn` / `zyadmin.yanhuoyiyou.cn` 全部 301 到新域名。

## 构建与同步

```bash
pnpm --filter @starflame/shared build
pnpm --filter @starflame/server build     # 需要时
pnpm --filter @starflame/web build
pnpm --filter @starflame/admin build

rsync -a --delete --exclude 'baidu_verify_codeva-baaorErIEa.html' --exclude 'download' --exclude 'desktop' --exclude '.user.ini' --exclude 'assets/' \
  apps/web/dist/ /www/wwwroot/starflame-workboard-web/
rsync -a apps/web/dist/assets/ /www/wwwroot/starflame-workboard-web/assets/
rsync -a --delete --exclude '.user.ini' --exclude 'assets/' apps/admin/dist/ /www/wwwroot/starflame-workboard-admin/
rsync -a apps/admin/dist/assets/ /www/wwwroot/starflame-workboard-admin/assets/
rsync -a apps/server/dist/ /www/wwwroot/starflame-workboard/apps/server/dist/
rsync -a packages/shared/dist/ /www/wwwroot/starflame-workboard/packages/shared/dist/
chown -R www:www /www/wwwroot/starflame-workboard-web /www/wwwroot/starflame-workboard-admin
pm2 restart starflame-workboard-api --update-env
```

`--exclude download` 不能省：web 的 `download/` 是静态下载页，独立于 web 构建，`--delete` 会把它删掉。
`--exclude desktop` 也不能省：它是旧下载页地址与老安装包更新路径的兼容入口，`--delete` 同样会把它删掉。
`--exclude .user.ini` 不能省：宝塔建的不动文件，rsync 删除会 `Operation not permitted`（exit 23）。
`assets/` 必须单独同步且不能带 `--delete`：CDN 可能仍返回旧版 `index.html`，旧版带 hash 的资源一旦被删就会 404，整个 Vue 无法启动（2026-12-25 线上故障即由此触发）。HTML 入口也必须 no-cache，否则发版后 CDN 会继续缓存旧入口。
网页端改动需要同时同步北京主站和香港站点（两处目录均为 `/www/wwwroot/starflame-workboard-web`），否则 ESA 不同边缘可能拿到不一致的构建。

## nginx 片段

`deploy/nginx/*.conf` 是线上配置的备份，改动时两边同步：

| 文件 | 线上位置 |
| --- | --- |
| zy.pretty-url.conf | extension/zy.starflameleap.com/pretty-url.conf |
| zyadmin.pretty-url.conf | extension/zyadmin.starflameleap.com/pretty-url.conf |
| zy.starflameleap.com.sw-cache.conf | extension/zy.starflameleap.com/sw-cache.conf |
| zy.html-nocache.conf | extension/zy.starflameleap.com/zz-html-nocache.conf |
| zy.download.conf | extension/zy.starflameleap.com/download-page.conf、extension/zy.yanhuoyiyou.cn/download-page.conf |
| zy.yanhuoyiyou.cn.redirect.conf | extension/zy.yanhuoyiyou.cn/redirect.conf |
| zyadmin.yanhuoyiyou.cn.redirect.conf | extension/zyadmin.yanhuoyiyou.cn/redirect.conf |
| ../legacy-sw/sw.js | /www/wwwroot/starflame-workboard-legacy/sw.js |

## 旧域名迁移的三个坑

1. **`/desktop/` 必须放行**：老安装包的 `UPDATE_BASE_URL` 写死 `https://zy.yanhuoyiyou.cn/desktop`，跳走就再也收不到更新。当前版本的更新清单与安装包已经统一在七牛 CDN（`https://zyoss.starflameleap.com/download/update/<channel>/`）；主站/旧域 nginx 仍把 `/desktop/<channel>/...` 302 到该目录，页面入口 `/desktop` 跳转到 `/download`。下载页后缀改成 `/download` 不影响桌面端检查更新与下载安装。
2. **`/sw.js` 不能 301**：浏览器要在旧域名上报到 `sw.js` 才能替换 Service Worker；一旦 301，旧 SW 永远不被替换，缓存壳会一直停在旧域名（表现为「打开是空白/旧页面，地址栏也不跳」）。所以旧域名单独提供 `deploy/legacy-sw/sw.js`——它清空所有 Cache Storage、把受控窗口 `navigate()` 到新域名，然后 `unregister()`。
3. **301 要带 `Cache-Control: no-store`**：否则 Chrome 会启发式永久缓存 301，改配置也拉不回来。nginx 里不能在 `if` 内 `add_header`（`add_header` 不允许在该上下文），用 `set $sf_legacy_cc "no-store"` + server 级 `add_header Cache-Control $sf_legacy_cc always` 实现。

## PWA / Service Worker 说明

- 网页端是 PWA（`vite-plugin-pwa`，`navigateFallback: 'index.html'`），**SW 会让重复访问直接命中缓存壳，连 301 都不会走**。用户看到「旧域名没跳转」大多是这个原因，不是 nginx 配错。
- `navigateFallbackDenylist` 放行 `/download/` 与旧地址 `/desktop/`，避免下载页被 SPA 抢走。
- 管理后台**没有** Service Worker。
- `sw.js` 现在两边都强制 `no-cache, no-store, must-revalidate`，保证发版后客户端能拿到新 SW。
