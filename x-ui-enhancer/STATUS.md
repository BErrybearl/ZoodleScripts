# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.3.1。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 0.3.1（操作栏托盘 + 多图清晰度与限高精修）：① 新增 `.xui-act-tray` 紧凑托盘收拢「复制 / 截图 / 全部」避免被 X `space-between` 撕开间距，图标统一 X 原生 `18.75px` / `34px` 高并精简为紧凑 `↓ 全部`；② 多图容器 `.xui-mg` 加最大高度上限 `min(560px, 68vh)`（4 图改 `16/10`，`+N` 展开时解除），避免宽列把推文拉得过长；③ 宽列多图 `pbs.twimg.com/media/` 的 `240x240/360x360/small` 缩略图自动升清为 `name=medium`（同步 `img.src` 与 `background-image`）。
- 0.3.0（11 路 GLM / MiniMax / DeepSeek 并发复核 + DeepSeek 修订）：① **媒体与操作栏根治**：删除媒体盒无条件 `position: relative !important`，改为零特异性 `:where(...) { position: relative; }` + 仅 `static` 节点加 `.xui-dl-anchor`，解决单图高度塌陷；视频 `max-height: 75vh` 限定非全屏并显式加 `:fullscreen` 还原与隐藏下载按钮；单图复用前主动清 `.xui-mg`；混排排除扩至 `videoComponent`/`<video>` 且保护媒体子元素；`ownMediaIn` 去嵌套重复；操作栏按钮补 `align-self: center !important`，相机图标改为线性描边 + 浅灰配色。② **排版与运行时加固**：防嵌套 `[dir="auto"]` 二次 `zoom` 叠乘、补全遗漏阅读区、修隐藏侧栏居中；观察器覆盖 `#layers`、既有 `article` 内部重渲染与 200 队列溢出全量兜底；修 `measureNavWidth` 首屏锁死 0、后台冷启动恢复、`onRoute` 尾部合并、`teardownPaused` 不删原生内联 style、Shadow DOM `composedPath` 快捷键守卫、`cycleColPreset` 上边界与拖拽消抖；GraphQL 加 `video_info` 预筛与 `fetch` 同步 clone；截图改原图/400px 头像并保留 emoji；下线 `restoreExternalTitles`，去噪新增清爽/极简预设，HLS 新增复制 ffmpeg 命令。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 **705** 项断言全绿并接入 `npm test`（全仓 **821/0**，元数据 0 问题）；`tests/headless-colwidth.js`（无头 Edge CDP 1920×1080 真实 X 结构）实测 **PASS**：容器 `zoom` 全为 `1`、单图 `position=absolute` / `height=270px` 不塌陷、全屏视频 `max-height=none` 且隐藏下载按钮、混排不进宫格、详情页操作栏按钮垂直居中偏差 `0.01px`、嵌套 `[dir="auto"]` 不叠乘、分享菜单对齐 `dx=0px, dy=0px`、`onRoute` `resize=0`、推文截图 Canvas `1376×428` PNG。
- 已知限制：流式视频直链依赖旁听到的 GraphQL `video_info.variants`；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following」为实验项（位于「高级」分类）。

## 决定与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库。
- **严禁对滚动/虚拟化容器加 CSS `zoom`**，亦**严禁对 `[data-testid="tweetPhoto"]` / `videoPlayer` / `videoComponent` 施加无条件 `position: relative !important`**（只允许零特异性 `:where(...)` 回退或仅 `static` 节点加 `.xui-dl-anchor`）。
- 列宽由纯 CSS `!important` + `.xui-wide-host` 驱动，`main` 保留 100% 上限；路由切换不派发合成 `resize`、不暴力拆注入物；滚动期间 `domObserver` 走 `addedNodes` 增量队列 + rAF 合并并覆盖 `#layers`。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离），右下角胶囊 + 就地浮层，即时生效、无保存按钮；每个功能模块 `try/catch` 降级。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数；网络侧仅被动旁听含 `video_info` 的 GraphQL 响应。

## 待办

- 真机验证 v0.3.0：单图加载、视频最大化全屏、视频+图片混排、详情页与时间流操作栏按钮居中与视觉一致性、返回主页不闪白与长距离下滑不空白、去噪预设与高清带 emoji 推文截图。
- 按需从 v0.3.x 候选挑项推进（本地关键词/作者静音、中英文分语言倍率、看原图直链/灯箱大图下载、媒体最大高度可控滑块）。
