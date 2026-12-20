# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.5.4**（2,896 行；清晰模块化，不设硬行数上限）。用法见 [README.md](README.md)。
- 0.5.4：彻底修复 X 视频下载失效（如直接冷启动打开推文）：① 猫抓式四层检索（网络旁听 + `Response.json/text`、`PerformanceObserver` 资源层、React Fiber 只读兜底、`mediaId` 跨表回退）；② `GM_download` → `GM_xmlhttpRequest` blob → 持久直链复制框三级降级；③ 纯 JS `.m3u8` 解析 + 4 并发分片合并 Blob 下载，独立音轨弹选择框不产无声视频；④ 本体卡片视频放行、`tweetMeta` 防详情页串号、浮动按钮竞态与 `hlsBox` 生命周期修复。
- 离线测试：`tests/test-x-ui-enhancer.js` **940/0**（全仓 **1056/0**，元数据 0 问题）；`tests/headless-colwidth.js`（无头 Edge CDP 1920×1080）**PASS**。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 所有取链均为被动旁听或本机只读内存 / 性能条目；下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不主动构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.5.4：直接打开单条推文与时间线悬停下载视频（mp4 / 仅 HLS / 音画分离），确认失败时直链复制框与 HLS 选择框交互正常。
