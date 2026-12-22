# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.5.9**（2,970 行）。用法见 [README.md](README.md)。
- 0.5.9：`unlockPrimaryInner` 让 `section[role="region"]` 自身、`ScrollSnap-List` 与深层包装补 `.xui-wide-inner`，守卫 `cellInnerDiv` / `article` 防虚拟列表污染；`domObserver` 增加 `class` 旧值监听，React 抹掉布局类后自动恢复且不自激；被移除的 `.xui-act-tray` / `.xui-shot-btn` 自动补回；溢出分支保留后续推文与布局种子；`flushAddedNodes` 增加 URL 变化兜底，后台 `tick()` 同步记 `hiddenDirty`。保持零常驻监听、零 `:has()`、零容器级 `zoom`、零媒体盒 `position` 写入。
- 离线测试：`tests/test-x-ui-enhancer.js` **1009/0**（全仓 **1179/0**）；`tests/headless-colwidth.js`（无头 Edge CDP）**PASS**：v0.5.9 实测 `section[role="region"]` 自身解除后 1200px，抹掉 `.xui-wide-host`/`.xui-wide-inner` 后先缩回 600px、观察器自动恢复回 1200px；v0.5.7 多壳 5 推文连续流间隙 0px、`cellInnerDiv` 无污染。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.5.9：在 X 个人主页 `/<handle>` 异步挂载后确认 `section[role="region"]` 拉宽、React 重渲染后布局类自动恢复；连续滚动核对时间线间距、媒体舞台与按需视频下载。
