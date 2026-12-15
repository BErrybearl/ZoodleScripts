# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.4.0（**2,246 行**，较 0.3.1 的 4,500 行精简 50.1%，功能 100% 保留）。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 0.4.0（`pi` 独立 worktree 架构级重铸 + 主控验收合并）：① **架构瘦身**：现代 ES2020+ 分层提纯、模板字面量合并 CSS、声明式单分发器 + Shadow DOM 单事件委托（取代 60+ 监听器）+ 控件引用缓存 `rowMap`、精简 Canvas 截图引擎与数据表图标，总行数降至 **2,246 行**且 `STORE_KEY` / 所有设置键 100% 向下兼容。② **性能与边界**：增量 DOM 队列改 `Set` O(1) 去重、GraphQL 改 `video_info` 预筛 + 显式迭代栈跳过非媒体子树；完整保留 v0.3.0/v0.3.1 全部真机红线（零容器 `zoom`、单图零特异性 `:where` + `.xui-dl-anchor`、全屏视频解除 `max-height`、混排保护、操作栏 `.xui-act-tray` 0px 居中、宽列多图限高 `min(560px, 68vh)` 与 `upgradePhotoQuality` 自动升清）。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 **729** 项断言全绿并接入 `npm test`（全仓 **845/0**，元数据 0 问题，含体积门禁 ≤2,300 行、500KB GraphQL 预筛与 100 次 `apply()` 性能基准、损坏 JSON/空 DOM 边界回归）；`tests/headless-colwidth.js`（无头 Edge CDP 1920×1080 真实 X 结构）实测 **PASS**：容器 `zoom=1`、单图 `position=absolute / height=270px`、全屏视频 `max-height=none`、混排不进宫格、详情操作栏垂直中心偏差 `0px`、嵌套 `[dir="auto"]` 不叠乘、分享菜单 `dx=0px, dy=0px`、`onRoute resize=0`、推文截图 Canvas `1376×428` PNG。
- 已知限制：流式视频直链依赖旁听到的 GraphQL `video_info.variants`；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following」为实验项（位于「高级」分类）。

## 决定与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库；脚本行数长期守在 **≤ 2,300 行** 门禁内。
- **严禁对滚动/虚拟化容器加 CSS `zoom`**，亦**严禁对 `[data-testid="tweetPhoto"]` / `videoPlayer` / `videoComponent` 施加无条件 `position: relative !important`**。
- 列宽由纯 CSS `!important` + `.xui-wide-host` 驱动，`main` 保留 100% 上限；路由切换不派发合成 `resize`、不暴力拆注入物；滚动期间 `domObserver` 走 `Set` 增量队列 + rAF 合并并覆盖 `#layers`。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离 + 单一事件委托），右下角胶囊 + 就地浮层，即时生效、无保存按钮；每个功能模块 `try/catch` 降级。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数；网络侧仅被动旁听含 `video_info` 的 GraphQL 响应。

## 待办

- 真机验证 v0.4.0：确认单图、全屏视频、图文混排、宽列多图清晰度与限高、操作栏托盘居中、返回主页零闪白与长距离下滑不空白、面板全部控件（含分类重置与导入导出）均正常。
- 稳跑 1–2 周后再决定是否挑装新功能（本地关键词/作者静音、灯箱大图下载）。
