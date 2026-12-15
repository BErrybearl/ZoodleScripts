# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.2.9。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 功能：阅读与宽度（字号 85–150% + 预设档位 / 分区块覆盖 / 列宽 600–1400px + 预设档位 / 行高与加粗 / 媒体自适应）＋ 三大去噪（13 开关，默认全关）＋ 多图（3 张以上）九宫格（3/4/5–9 布局 + 三方案，默认开；1–2 张原生）＋ 媒体下载与推文截图一键分享（原图 / 视频 mp4 / 流式直链 / 全部下载 / 推文卡片 PNG 复制与保存 / 一键复制纯净链接与 Markdown 引用）＋ 右下角等比胶囊 + 就地浮层设置（三态主题、顶部标签页、搜索与空状态、一键暂停脚本、快捷键 `Alt+,` / `Alt+[/]` / `Alt+↑↓`）＋ 自定义 CSS 兜底。
- 0.2.9（DeepSeek 独立复核 + 根治修复）：① **彻底移除容器级 `zoom`**：删除 `#react-root`、`#layers`、`primaryColumn`、`sidebarColumn` 上的 `zoom`，字号缩放改由内容文本叶变量（`--xui-fs-main` / `--xui-fs-sidebar` / `--xui-fs-modal` / `--xui-gs`）驱动，消除 Chromium 128+ 标准化 `zoom` 下 X 虚拟列表坐标失配导致的下滑白块与整屏空白；列宽直接为 CSS px，弹层天然 1:1 零偏移。② **消除返回主页过度刷新**：删除 `nudgeResize()`（零合成 `resize`）、路由不再暴力 `resetInjected()`、删除 4 次定时 `apply()` 与 `didDefaultFollowing` 重置，`patchHistory()` 异步化 + 80ms 去重。③ **根除滚动高频回流**：移除 `setInterval(4000)`、`colObserver` 60ms 自激循环与 8 层祖先内联样式写回；`apply()` 变量/类 diff 缓存、`availableColWidth()` 缓存导航宽、`domObserver` 改为 `addedNodes` 增量队列 + rAF 合并、`addDownloadButtons()` 零 `getComputedStyle`、`applyMediaGrid()` 签名缓存、删除 `tweetPhoto img { max-height: 75vh }` 留白隐患。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 **593** 项断言全绿并接入 `npm test`（全仓 709/0，元数据 0 问题）；`tests/headless-colwidth.js`（无头 Edge 1920×1080 真实 X 结构）实测 PASS：容器 `zoom` 全为 `1`、列宽 700→700px / 1200→1200px、分享菜单对齐 `dx=0px, dy=0px`、推文正文 `115%→1.15 / 140%→1.4`、`onRoute` `resize=0` 且保留注入物、胶囊 `115%→43.69px / 140%→53.19px`、推文截图 Canvas `1376×428` PNG。
- 已知限制：流式视频直链依赖旁听到的 GraphQL `video_info.variants`；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following / 还原外链标题」为实验项。

## 决定与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库。
- **严禁对滚动/虚拟化容器加 CSS `zoom`**：绝不对 `html` / `body` / `#react-root` / `#layers` / `main` / `primaryColumn` / `sidebarColumn` / `cellInnerDiv` / `article` 施加 `zoom`；字号倍率只作用于内部内容文本叶。
- 列宽由纯 CSS `!important` + `.xui-wide-host`（`WeakSet` 缓存，只对新挂载 `primaryColumn` 标记一次、不写祖先内联样式、不挂 `colObserver`）驱动，`main` 保留 100% 上限。
- 路由切换不派发合成 `resize`、不暴力拆注入物；滚动期间 `domObserver` 只做 `addedNodes` 增量队列 + rAF 合并，不跑全量 `querySelectorAll('article')` 与周期定时器。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离），右下角胶囊 + 就地浮层，即时生效、无保存按钮；每个功能模块 `try/catch` 降级。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数；网络侧仅被动旁听 GraphQL `video_info.variants`。

## 待办

- 真机验证 v0.2.9：从推文详情多次返回主页 `/home`，确认不再闪白重载；在时间流持续下滑数千像素，确认不再出现白块或整屏变白；确认字号 115%–140%、列宽 600–1400px、分享菜单对齐、推文截图与九宫格均正常。
- 真机逐项核对去噪选择器命中与 v0.2.4 视频直链下载。
