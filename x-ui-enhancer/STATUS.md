# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.6.1**（约 3,300 行）。用法见 [README.md](README.md)。
- 0.6.1：新增 `layoutOffset`（-400~400px，默认 0）与纯函数 `computeLayoutOffsets()`，支持三栏（`--xui-off-l/r`）与单栏居中（`--xui-pad-l/r`）精确水平平移、自动限幅零溢出、零页面 `transform`；设置面板「宽度与布局」新增滑块、快捷档位（偏左 -120 / 默认居中 0 / 垂直标签 +100 / 右移 +180）与「可视化拖动对齐」（顶部 HUD 手柄 + 中线参考线 + 重置/取消/保存 + Enter/Esc）。
- 0.6.0：缓存 `--xui-sb-w` 替代硬编码 350px，消除路由切换 `xui-no-sidebar` 双回流并增加 250ms 过渡护栏；`sweepNarrowInner` 改 `WeakMap` 缓存、`flushAddedNodes` 叶节点剪枝、`onMediaPointerOver` 早退、`syncGridHosts` 内联短路、`onRoute` 复查减为 150/450ms；截图释放 `ImageBitmap.close()`、取图超时 `abort()` 在途 GM 请求；合并 HLS 弹窗模板 `renderHlsModal`。
- 离线测试：`tests/test-x-ui-enhancer.js` **1101/0**（全仓 **1271/0**）；`tests/headless-colwidth.js`（无头 Edge CDP）**PASS**：19 组多视口布局零溢出，三栏 `+100px` 与隐藏右栏 `+120px` 位移误差均为 0px。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.6.1：在 Edge 垂直标签栏环境下打开「宽度与布局 → 可视化拖动对齐」或点「垂直标签 +100」，确认对齐顺手、保存后跨页面稳定且无横向溢出。
