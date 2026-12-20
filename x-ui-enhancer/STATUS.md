# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.5.2（**2,253 行**，≤ 2,300 行门禁）。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 0.5.2（6 路 DeepSeek 并发复核 + `pi` 独立 worktree 修订）：① **4 图空白与嵌套修复**：`mediaGroupFor` 命中全量照片纯媒体容器，新增 `.xui-mg-host`/`.xui-mg-col`/`.xui-mg-cell` 清零外层 `padding-bottom` 占位盒并展平 2 列嵌套 flex；② **操作栏按钮对齐**：统一 `20px` 行盒 + `::before` 悬停光晕（不撑高 `[role="group"]`），`SHOT_ICON` 纵向撑满与书签/分享齐平；③ **7 项后台 Bug 修复**：指针移出隐藏顺序、`hideFloatDl` 生命周期与状态清理、后台 MutationObserver 节流、`upgradePhotoQuality` `WeakMap`+8s 超时+500 上限、`exportJson` 4s 释放、`importJson` 同步面板/分类、`routeRechecks` 清理与暂停守卫；④ **性能与精简**：移除 `[role="group"]` 恢复操作栏签名短路、`wideDirty`/`fullCss()` 记忆化、指针与 `hadGrid` 热路径提速，清理死代码并合并重复 helper 至 2,253 行。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 **846** 项断言全绿并接入 `npm test`（全仓 **962/0**，元数据 0 问题）；`tests/headless-colwidth.js`（无头 Edge CDP 1920×1080 真实 X 结构）实测 **PASS**（含 4 图嵌套 `rightGap=0px`/`bottomGap=0px`、操作栏 `groupH=20px` 中心偏差 `0px`）。
- 已知限制：流式视频直链依赖旁听到的 GraphQL `video_info.variants`；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following」为实验项（位于「高级」分类）。

## 决定与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库；脚本行数长期守在 **≤ 2,300 行** 门禁内。
- **零侵入媒体 DOM 红线**：严禁对滚动/虚拟化容器加 CSS `zoom`，严禁对 `[data-testid="tweetPhoto"]` / `videoPlayer` / `videoComponent` 写 `position: relative` 或内部 `appendChild` 按钮（统一走 Shadow DOM 唯一浮动按钮 `.xui-float-dl`），严禁在 CSS 中引入高开销 `:has()`。
- 列宽由纯 CSS `!important` + `.xui-wide-host` 驱动，`main` 保留 100% 上限；路由切换不派发合成 `resize`、不暴力拆注入物；滚动期间 `domObserver` 走 `Set` 增量队列 + rAF 合并并覆盖 `#react-root` 与 `#layers`（不双观察 `body`）。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离 + 单一事件委托），右下角胶囊 + 就地浮层，即时生效、无保存按钮；每个功能模块 `try/catch` 降级。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数；网络侧仅被动旁听含 `video_info` 的 GraphQL 响应且暂停态完全静默。

## 待办

- 真机验证 v0.5.2：确认 4 图不再出现底部大空白与右侧留白；确认操作栏 Grok / 书签 / 分享 / 相机 / `↓ 全部` 居中平齐；确认悬停浮动下载按钮移出必隐、搜索页与个人主页及日常刷流流畅无退化。
- 稳跑 1–2 周后再决定是否挑装新功能（本地关键词/作者静音、灯箱大图下载）。
