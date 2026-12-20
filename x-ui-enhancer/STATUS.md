# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.5.5**（2,772 行）。用法见 [README.md](README.md)。
- 0.5.5：彻底零常驻监听——移除 `fetch` / `XMLHttpRequest` / `Response.prototype` 挂钩、`PerformanceObserver` 与常驻 `videoCache` / `perfMediaMap`；仅在点击下载瞬间按需解析（React Fiber 深挖至 `article` / `memoizedState` / `unified_card`，严格 `mediaId` 过滤；`performance.getEntriesByType('resource')` 瞬时快照，同一击局部 `ctx` 共用）；保留 `GM_download` → blob 降级与纯 JS HLS 4 并发分片下载器。
- 离线测试：`tests/test-x-ui-enhancer.js` **937/0**（全仓 **1053/0**，含静态/运行时反向门禁）；`tests/headless-colwidth.js`（无头 Edge CDP）**PASS**。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不主动构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.5.5：直接打开单条推文与时间线悬停下载视频（mp4 / 仅 HLS / 音画分离），确认按需解析在零常驻钩子下正常、失败时直链复制框与 HLS 选择框交互正常。
