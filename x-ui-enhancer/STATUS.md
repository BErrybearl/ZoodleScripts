# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.5.6**（2,888 行）。用法见 [README.md](README.md)。
- 0.5.6：修复四类宽列布局 Bug——视频/混排/1–2 GIF 由 `.xui-vhost` 有界 `aspect-ratio` 舞台 + `.xui-vchain` 铺满消除下方大空白与右侧留白（保留单视频 340px 保底，全屏 `max-height:none`）；5–9 图补显式 `aspect-ratio`，`.xui-mg-host` 去深度上限并中和中间 `absolute` 祖先，`syncGridHosts` 在签名早退前同步；`.xui-mg-cell` 补齐 `a`/`div` 包装层铺满防 4 竖图变窄条；`unlockPrimaryInner` 解除个人主页深层 `max-width:600px` 并扩大 `onRoute` 复查至 150/400/900ms。保持零常驻监听、零 `:has()`、零媒体盒 `position` 写入。
- 离线测试：`tests/test-x-ui-enhancer.js` **969/0**（全仓 **1085/0**，含静态/运行时反向门禁）；`tests/headless-colwidth.js`（无头 Edge CDP，8 组 v0.5.6 宽列夹具）**PASS**。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不主动构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.5.6：分别检查 2 视频并排、单竖屏视频（含全屏）、视频+图混排、5 图/4 竖图九宫格与个人主页 `/<handle>` 的拉宽与字号缩放；并复核按需视频下载（mp4 / 仅 HLS / 音画分离）。
