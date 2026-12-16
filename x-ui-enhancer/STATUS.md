# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.5.1（**2,347 行**，≤ 2,350 行门禁）。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 0.5.1（6 路 DeepSeek 并发复核 + `pi` 修订）：彻底修复 `/search` 与 `/<handle>` 个人主页部分功能失效——路由比对扩至 `pathname+search+hash` 并加 `reconcileRoute` 异步复查；`markWideAncestors` 取消 8 层截断且防 `.xui-sidebar-host` 误伤含主列公共父行；`/search` 保护筛选栏与主列搜索框；媒体 Tab 无 `article` 格子支持 `.xui-float-dl` 浮动下载；补齐资料头/`UserCell`/搜索框字号与 `[role="tab"] span` 收窄；观察器补 `sidebarColumn`/`[role="group"]` 及溢出布局同步。
- 0.5.0（7 路 DeepSeek + GLM 并发复核 + `pi` 独立 worktree 修订）：① **媒体零侵入浮动按钮**：彻底删除媒体盒 `:where(...){position:relative}`、`.xui-dl-anchor` 及内部 `.xui-dl-btn` 注入，改用 Shadow DOM 唯一浮动按钮 `.xui-float-dl`（悬停定位、移出/滚动/全屏隐藏），根治视频变窄控件重叠与混排塌陷。② **视频与混排根治**：删除 `<video> max-height:75vh` 黑边规则、宽列单视频保底 `340px` 宽、补齐 `:fullscreen` 外壳与视频规则；删除 `.xui-mg-other`（非纯照片直接降级回原生）、`OWN_CLASSES` 移出 `xui-mg-*`、`upgradePhotoQuality` 改为 `new Image()` 预加载后静默替换。③ **零 `:has()` 与热路径提速**：以 `.xui-act-group` / `.xui-sidebar-host` 彻底消灭 CSS `:has()`，合并多重 `:not()`，消除 `setupDomObserver` 双观察与 `flushAddedNodes` 重复扫描，`persistApply` 按字段分派，`walkGraphql` 并行栈 + 跳过非媒体请求，Canvas 换行 O(L)/O(log L)。④ **9 项边界漏洞清零**（引用推文截图、Unicode 码点防 emoji 乱码、空搜索框 Esc、暂停态网络/路由静默、`.m3u8` 走 HLS、诊断刷新、空文档容错、`tweetLink` 剥离后缀、局部 tablist）。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 **810** 项断言全绿并接入 `npm test`（全仓 **926/0**，元数据 0 问题）；`tests/headless-colwidth.js`（无头 Edge CDP 1920×1080 真实 X 结构）实测 **PASS**。
- 已知限制：流式视频直链依赖旁听到的 GraphQL `video_info.variants`；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following」为实验项（位于「高级」分类）。

## 决定与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库；脚本行数长期守在 **≤ 2,300 行** 门禁内。
- **零侵入媒体 DOM 红线**：严禁对滚动/虚拟化容器加 CSS `zoom`，严禁对 `[data-testid="tweetPhoto"]` / `videoPlayer` / `videoComponent` 写 `position: relative` 或内部 `appendChild` 按钮（统一走 Shadow DOM 唯一浮动按钮 `.xui-float-dl`），严禁在 CSS 中引入高开销 `:has()`。
- 列宽由纯 CSS `!important` + `.xui-wide-host` 驱动，`main` 保留 100% 上限；路由切换不派发合成 `resize`、不暴力拆注入物；滚动期间 `domObserver` 走 `Set` 增量队列 + rAF 合并并覆盖 `#react-root` 与 `#layers`（不双观察 `body`）。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离 + 单一事件委托），右下角胶囊 + 就地浮层，即时生效、无保存按钮；每个功能模块 `try/catch` 降级。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数；网络侧仅被动旁听含 `video_info` 的 GraphQL 响应且暂停态完全静默。

## 待办

- 真机验证 v0.5.0：确认竖屏视频面积舒展、控制栏无重叠、无上下黑边、全屏正常；确认视频+图片混排不再空白；确认悬停图片/视频右上角浮动下载按钮丝滑定位与点击下载正常。
- 稳跑 1–2 周后再决定是否挑装新功能（本地关键词/作者静音、灯箱大图下载）。
