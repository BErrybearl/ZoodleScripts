# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.7.3**（约 3,700 行）。用法见 [README.md](README.md)。
- 0.7.3：修复新版 XDS 用户个人主页（`/<handle>`）包装推文（如 `div[role="article"] > div > article[role="none"]`）截图按钮失效与数据提取缺失 Bug——移除 `inQuotedOrCard(b, art)` 的 `:scope > article` 直接子元素假设，按 `[id$="-attachments"]` 与主 `<article>` 精确区分主推文与嵌套引用推文，并补齐 `article[role="article"]` 兜底与 `mediaHitFromTarget` / `actionGroup` / `extractTweetCardData` 等周边核查修复。
- 0.7.2：根治 XDS 开启「取消顶栏吸顶（`hideTopBar`）」导致整屏白色遮挡的 CSS 包含块逃逸 Bug——将 `position:static !important;` 改为 `position:relative !important; top:auto !important;`（保留 `absolute inset-0` 背景子元素的包含块防逃逸），同时覆盖主顶栏（`main > .sticky.top-0`、`main > div > .sticky.top-0`）与非 `section`/`ul`/`article` 次级顶栏（`main > div > .sticky[class*="top-["]`、`main > div > div > .sticky[class*="top-["]`），继续排除 `h-screen`/`h-dvh`/`inset-0`；无头 Edge XDS 夹具补 `.xds-topbar-bg`（`position:absolute;inset:0;`）尺寸与 `scrollTo(0, 400)` 滚出视口回归验证全过。
- 0.7.1：修复 XDS 开启「取消顶栏吸顶（`hideTopBar`）」误伤 `<main>` 深层 `sticky` 容器导致顶部一整屏白屏的回归 Bug；CSS 收窄为仅命中 `main > .sticky.top-0` 与 `main > div > .sticky.top-0` 并排除 `h-screen` / `h-dvh` / `inset-0`（无 `:has(`）。
- 0.7.0：双架构自适应适配 X.com 新版 Tailwind CSS + Base UI + XDS (`data-app-frame`) 前端架构，完整保留旧版 `data-testid` 兼容；统一锚点层覆盖主列 `<main>` / 侧栏 `<aside>` / 导航 `[data-app-frame-nav]` / 顶层 `div[role="article"]`（排除 `[id$="-attachments"]` 内嵌套引用推文）；覆写 `--x-main-column-width` / `--x-timeline-max-width` 并解除 `[data-app-frame]` 宽钳制，支持两层 Grid 隐藏右栏单列居中与 `layoutOffset`；操作栏 `[id$="-counts"]`、媒体识别/九宫格/悬浮下载、截图提取、去噪开关、字号防叠乘全量兼容 XDS；`fiberVideoFallback` 增强支持 Relay/XDS 字段（严守零常驻监听）；新增 `setSafeHtml()` 兼容 Trusted Types。
- 0.6.1：新增 `layoutOffset`（-400~400px，默认 0）与纯函数 `computeLayoutOffsets()`，支持三栏（`--xui-off-l/r`）与单栏居中（`--xui-pad-l/r`）精确水平平移、自动限幅零溢出、零页面 `transform`；设置面板「宽度与布局」新增滑块、快捷档位与「可视化拖动对齐」HUD。
- 0.6.0：缓存 `--xui-sb-w` 替代硬编码 350px，消除路由切换 `xui-no-sidebar` 双回流并增加 250ms 过渡护栏；热路径缓存与边界修复。
- 离线测试：`tests/test-x-ui-enhancer.js` **1224/0**（全仓 **1394/0**）；`tests/headless-colwidth.js`（无头 Edge CDP）**PASS**：旧版 19 组多视口布局 + XDS 新架构（700→700 / 1200→1200 / 三栏对称 / 三栏+100 delta=100px / 隐藏右栏 center=0px、+100=100px / 4 图九宫格 cover / 操作栏托盘与引用推文排除 / 个人主页包装推文操作栏托盘与 Canvas PNG 截图 1376×600 / 去边框 / `hideTopBar` 仅 53px 顶栏变为 `relative`、`.xds-topbar-bg` 保持 898×53px 不逃逸、`scrollTo(0, 400)` 后 `y=-400px` 滚出视口、`section`/`h-screen` 保持 `sticky`、tweetY 53→53px）全部零溢出。真实 `https://x.com/X` 在无头 Edge 访问返回 HTTP 403（Cloudflare / `x-server: x-web` 反爬拦截），待真机已登录浏览器复验。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.7.3：在最新版 X.com（XDS `data-app-frame`）已登录真机浏览器验证用户个人主页（`/<handle>`，含置顶/转帖/带引用推文卡片）推文操作栏截图/复制/下载按钮挂载与 PNG 生成、开启「取消顶栏吸顶」后无顶部白屏且顶栏/次级标签栏随页面滚走，并验证主列拉宽（含 1200px）、隐藏右栏居中与 `layoutOffset` 对齐、多图九宫格、视频/GIF 悬停下载与按需解析、去噪开关及 Trusted Types 环境无控制台报错。
