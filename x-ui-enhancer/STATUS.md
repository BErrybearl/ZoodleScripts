# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.6.0**（约 3,180 行）。用法见 [README.md](README.md)。
- 0.6.0：缓存实测侧栏宽 `--xui-sb-w` 替代硬编码 350px，消除路由切换期间 `xui-no-sidebar` 无条件删类双回流，增加 250ms 路由过渡防闪跳护栏；`sweepNarrowInner` 改 `WeakMap` 缓存（仅种子挂载且预算未耗尽时写入，深度 12/预算 150），`flushAddedNodes` 叶节点快速剪枝，`onMediaPointerOver` 同盒早退，`syncGridHosts` 内联短路，`onRoute` 复查减为 2 次（150/450ms）；截图渲染后调用 `ImageBitmap.close()`，取图超时真正 `abort()` 在途 GM 请求；HLS/直链/音画分离弹窗合并为 `renderHlsModal`。保持零常驻监听、零 `:has()`、零容器级 `zoom`、零媒体盒 `position` 写入。
- 0.5.10–0.5.12：修复时间流偏右与三栏对称居中、截图头像与配图多策略降级取图、宽列视频保底 `min(340px,100%)`、九宫格占位盒识别加深及个人主页无语义 600px 深层包装兜底拉宽。
- 离线测试：`tests/test-x-ui-enhancer.js` **1077/0**（全仓 **1247/0**）；`tests/headless-colwidth.js`（无头 Edge CDP）**PASS**：17 组多视口布局零溢出，宽屏居中偏差 0px、三栏左右留白完全对称。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.6.0：在 Edge 中更新到 v0.6.0，切换首页 / 个人主页 / 搜索页，确认主时间流与侧边栏位置稳定不跳动、滚动流畅、截图头像与配图正常显示。
