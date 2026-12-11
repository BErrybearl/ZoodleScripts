# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.2.1。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 功能：阅读与宽度（全局字号倍率 / 分区块覆盖 / 时间线列宽 / 行高与加粗 / 媒体自适应）＋ 三大去噪（推广广告、页面杂物、布局精简共 13 个开关，默认全关）＋ 媒体下载（图片原图 / 视频 mp4 / 全部下载 / 文件名前缀）＋ 5 组设置面板与搜索过滤 ＋ 自定义 CSS 兜底 ＋ 可拖动设置按钮（52px、高对比、记住位置、脚本菜单入口）。
- 0.2.1 修复真机反馈三问题：① 列宽联动（解除主列父级/外层容器 `max-width` 钳制 + 按字号倍率做宽度补偿，真正撑开、避免“字号大而列窄”的显示异常）；② 设置按钮加大到 52px、高对比配色、tooltip；③ 设置按钮可拖动、记住位置（`GM_setValue`）、窗口变小保持可见、可恢复默认，并加 `GM_registerMenuCommand`（打开设置 / 恢复设置按钮位置）。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 113 项断言全部通过；`npm test` 汇总运行各脚本测试并静态校验全部 `*.user.js` 元数据（`@version` 与脚本内版本号一致、`@updateURL`/`@downloadURL` 一致）通过。
- 已知限制：未做真机逐项验证（选择器随 X 改版可能失效）；X 大量视频走 MSE（`blob:`）无法直取 mp4，会降级提示；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following / 还原外链标题」为实验项、尽力而为。

## 设计与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库。
- 视觉改动集中在单个 `<style>` + CSS 自定义属性 + `html` 状态类，不逐元素写内联样式；全局放大用 `#react-root { zoom }` 并做宽度反算防溢出；列宽另通过 JS 给主列祖先链打 `.xui-wide-host` 解除父级/外层 `max-width` 钳制，真正撑开。
- 设置面板为独立 Shadow DOM 挂载点（`all: initial` 隔离），不被 X 样式污染、也不污染 X；深浅色按 X 背景亮度自动适配。
- 每个功能模块 `try/catch` 降级，单模块失效不影响其它；下载仅在用户点击时经 `GM_download` 向 X 的 CDN 取该媒体文件本身，无其它网络请求。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `fetch` / `XMLHttpRequest` / `WebSocket` / `eval` / `new Function`。

## 待办

- 真机逐项核对选择器命中：推广帖识别、趋势栏 / 推荐模块 / Grok·Calls·Money / 浏览量 / 顶栏 / 时间线边框 / 搜索栏的隐藏。
- 真机确认列宽滑块明显改变主列宽度、字号放大后换行正常、无横向溢出；确认设置按钮拖动/记忆位置/恢复默认与脚本菜单入口可用。
- 核对下载按钮在首页 / 详情 / 搜索 / 通知 / 个人页的注入与点击下载、原图与视频源解析、全部下载、blob 视频降级提示。
- 视需要把本脚本测试接入根 `scripts/test.js` 的 `SUITES`（当前以 `node x-ui-enhancer/tests/test-x-ui-enhancer.js` 直接运行）。
