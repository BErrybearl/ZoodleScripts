# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) **0.5.12**（约 3,130 行）。用法见 [README.md](README.md)。
- 0.5.12：个人主页头部无语义 max-width/width:600px 深层包装按计算样式扫描解除（sweepNarrowInner，限频 500ms，只扫头部静态区，跳过推文单元/媒体/虚拟列表轨道）。\n- 0.5.11：截图取图改多策略回退（GM arraybuffer→createImageBitmap→页面 fetch→跨域 img，候选 URL 降级，22s 总超时可取消），修复头像与配图缺失；宽列视频保底改 `min(340px,100%)` 修复窄容器右侧被裁；九宫格祖先占位识别加深到 14 层并识别 computed aspect-ratio/min-height/多余高度，修复宫格下方空白。\n- 0.5.10：修复时间流整体偏右问题——默认三栏统一 `header`/`main` 的 `flex-basis` 并在 `availableColWidth` 中扣除可见侧栏宽度，1024–2560px 全程左右对称、零横向溢出；隐藏右栏或无侧栏（`xui-no-sidebar`）时固定 `header` 宽、对 `main` 施加 `clamp(0px, vw - nav - col, nav)` 右补偿内边距，并用 `margin:auto` 兼容行/列向 flex 实现屏幕精确水平居中（宽屏偏差 0px，窄屏平滑退让）；同步 `--xui-nav-w`/`--xui-vw` 并在诊断 tooltip 追加居中偏差。保持零常驻监听、零 `:has()`、零容器级 `zoom`、零媒体盒 `position` 写入。
- 离线测试：`tests/test-x-ui-enhancer.js` **1065/0**（全仓 **1235/0**）；`tests/headless-colwidth.js`（无头 Edge CDP）**PASS**：17 组多视口布局（1024/1280/1440/1920/2560px × 三栏/隐藏右栏/列向 `main`/搜索页/无侧栏）全部零溢出，隐藏右栏与无侧栏宽屏居中偏差 0px、三栏左右留白完全对称。

## 决定与约束

- 单文件用户脚本、零运行时依赖、零 CDN / `eval` / `new Function` / `WebSocket`；不改扩展、不加构建。
- 零侵入媒体 DOM：不写容器 `zoom`、不用 `:has()`、不给 `tweetPhoto`/`videoPlayer`/`videoComponent` 写 `position: relative` 或盒内按钮；统一 Shadow DOM 浮动按钮 `.xui-float-dl`。
- 零常驻监听：平时不包装任何网络 API、不挂 `PerformanceObserver`、不建后台缓存；点击时只读本机 Fiber / performance 资源条目，下载仅在用户点击时向白名单 `pbs.twimg.com` / `video.twimg.com` 发起；不构造 GraphQL 请求、不合成 `resize`。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；无个人路径 / 账号 / token / `WorkHub` 字样。

## 待办

- 真机验证 v0.5.10：在 Edge 中刷新并更新到 v0.5.10，分别检查开启/关闭「隐藏右侧趋势栏」及个人主页、搜索页下时间流是否水平居中、无横向溢出。
