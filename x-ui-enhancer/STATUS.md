# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.5.3（**2,329 行**，保持清晰模块化、不设硬性行数上限）。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 0.5.3（4 路 DeepSeek 并发复核 + `pi` 独立 worktree 修订）：① **多 GIF / GIF+图九宫格**：新增 `isGifBox()` 负向优先识别（正向认 `tweet_video_thumb`/`tweet_video`/叶子 `GIF`/`aria-label`，负向命中 `[role="slider"]`/全屏按钮/`ext_tw_video`/`amplify_video` 强制判非 GIF，不靠裸 `loop`）与 `ownGridMedia()`，普通视频混排继续严格退化回原生；② **轮播兼容与下载加固**：`inQuotedOrCard()` 放行纯媒体轮播 `div[role="link"]`、`mediaGroupFor()` 改以 `[data-testid="reply"]` 止步不再被轮播 `role="group"` 截断；翻页箭头标 `.xui-mg-nav` 隐藏、`.xui-mg-host`/`.xui-mg` 中和横向溢出/固定高/`translateX`、高特异度豁免 `.xui-video-floor` `340px` 下限、`<video>` `cover` 去黑边；`posterFor()` 补读 `video[poster]` 与背景图防多 GIF 下载串号；③ 解除单测 `<= 2300` 硬行数门禁。
- 离线测试：`tests/test-x-ui-enhancer.js` **868/0**（全仓 **984/0**，元数据 0 问题）；`tests/headless-colwidth.js`（无头 Edge CDP 1920×1080）实测 **PASS**（4 图与 4 GIF 2×2 均 `rightGap=0px`/`bottomGap=0px`、操作栏 `groupH=20px` 中心偏差 `0px`）。
- 已知限制：流式视频直链依赖旁听到的 GraphQL `video_info.variants`；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following」为实验项（位于「高级」分类）。

## 决定与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库；保持清晰模块化、不设硬性行数上限（用户 2026-12-20 明确）。
- **零侵入媒体 DOM 红线**：严禁对滚动/虚拟化容器加 CSS `zoom`，严禁对 `[data-testid="tweetPhoto"]` / `videoPlayer` / `videoComponent` 写 `position: relative` 或内部 `appendChild` 按钮（统一走 Shadow DOM 唯一浮动按钮 `.xui-float-dl`），严禁在 CSS 中引入高开销 `:has()`。
- 列宽由纯 CSS `!important` + `.xui-wide-host` 驱动，`main` 保留 100% 上限；路由切换不派发合成 `resize`、不暴力拆注入物；滚动期间 `domObserver` 走 `Set` 增量队列 + rAF 合并并覆盖 `#react-root` 与 `#layers`（不双观察 `body`）。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离 + 单一事件委托），右下角胶囊 + 就地浮层，即时生效、无保存按钮；每个功能模块 `try/catch` 降级。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数；网络侧仅被动旁听含 `video_info` 的 GraphQL 响应且暂停态完全静默。

## 待办

- 真机验证 v0.5.3：确认多 GIF / GIF+图推文进入九宫格、无截断/黑边/底部白框且悬停下载正常，普通视频与视频+图混排保持原生不退化；确认 4 图与操作栏按钮对齐正常。
- 稳跑 1–2 周后再决定是否挑装新功能（本地关键词/作者静音、灯箱大图下载）。
