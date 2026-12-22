# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.5.8**（2,909 行）。用法见 [README.md](README.md)。
- 0.5.8：高级设置新增默认关闭的「诊断日志」，开启后记录 `attempt` 降级异常与最近 30 条内存诊断并输出到控制台，不采集页面内容；致命启动异常即使关闭开关也强制记录并输出，不再完全静默；公开接口增加 `getDiagnostics()` / `clearDiagnostics()`。保持零常驻监听、零 `:has()`、零容器级 `zoom`、零媒体盒 `position` 写入。
- 离线测试：`tests/test-x-ui-enhancer.js` **988/0**（全仓 **1158/0**，含静态/运行时反向门禁）；`tests/headless-colwidth.js`（无头 Edge CDP，含 v0.5.7 真实 X 多壳 5 推文连续流夹具与 8 组 v0.5.6 宽列夹具）**PASS**：外壳 `padding:12px 16px` 完好、`User-Name` 可见、`cellInnerDiv` 无 `.xui-wide-inner`、相邻推文间隙 0px 零重叠。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不主动构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.5.8：在 X 时间线连续滚动核对带视频/4 图/5 图/纯文推文的间距与 `User-Name` 显示，复核个人主页 `/<handle>` 拉宽、宽列视频舞台与按需视频下载（mp4 / 仅 HLS / 音画分离），并确认诊断日志默认关闭、开启后能看到降级异常。
