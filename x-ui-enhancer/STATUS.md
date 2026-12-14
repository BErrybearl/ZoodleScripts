# X 界面优化 · X UI Enhancer 状态

## 当前

- 版本：[x-ui-enhancer.user.js](x-ui-enhancer.user.js) 0.2.7。安装、试用与开发步骤见 [README.md](README.md)。
- 已并入 `zoodle-scripts` 公开合集仓（第 3 个脚本，与 universal-clipper / yt-time-sort 同仓），脚本头部带 Raw `@updateURL` / `@downloadURL`，可由脚本管理器自动更新。
- 功能：阅读与宽度（字号 85–150% / 分区块覆盖 / 列宽 600–1400px / 行高与加粗 / 媒体自适应）＋ 三大去噪（13 开关，默认全关）＋ 多图（3 张以上）九宫格（3/4/5–9 布局 + 三方案，默认开；1–2 张保持原生）＋ 媒体下载（原图 / 视频 mp4 / 流式视频直链 / 全部下载 / 文件名前缀）＋ 右下角胶囊 + 就地浮层设置（顶部标签页 5 分类、搜索、改动标记、记住展开、面板字号跟随全局）＋ 自定义 CSS 兜底。
- 0.2.7：① **彻底修真机列宽失效**（5 重真因）：`primaryColumn` 改 `flex: 0 0 auto !important` 禁止被 flex 压缩；`.xui-wide-host` 与祖先内联解除固定像素 `width`（真实 X `main > div` 常用 `width: 990px` 而非 `max-width`）并放开 `primaryColumn > div > div` 的 `max-width`；`availableColWidth` 改为优先量 `header nav` 宽并封顶防大屏误扣居中留白；多 `primaryColumn` 全部遍历且诊断优先选可见主列；`scheduleColSync` 同步写 `--xui-col` 并无条件幂等重压祖先；`colLimiter` 补齐固定 `width` 限制识别。② **性能与交互优化**：面板关闭或诊断行不可见时跳过 `updateColDiag` 避免强制重排；`onRoute` 清理旧定时器防连点冲突；`videoCache.byTweet/byKey` 加 FIFO 上限（300/400）；多图 `compact` 改 `gap:1px` + `16:9` 与 `grid` 区分；`downloadAll` 纯 HLS 弹 m3u8 复制框；`isPromoted` 仅扫叶子 `span`；`hideTrends` 说明澄清；测试接入根 `scripts/test.js`。
- 离线测试：`tests/test-x-ui-enhancer.js` 共 **326** 项断言全绿并接入 `npm test`（全仓 442/0，元数据 0 问题）；`tests/headless-colwidth.js`（本机无头 Edge，缺失自动 SKIP）在 1920×1080 还原真实 X 结构（`header flex-grow:1` 510.2px + `nav` 316.3px + `main > div` 固定 `width:990px` + `sidebar 350px`）实测：700→700px、1200→1200px、React 重写 600/990 后回到 1200px，诊断正确报出 `max-width:800px` 与固定 `width:800px`，2 图原生 / 3 图 cover 透明底 / compact `gap:1px`。
- 已知限制：未做真机逐项验证（选择器随 X 改版可能失效）；流式视频直链依赖旁听到的 GraphQL `video_info.variants`（需该推文响应已加载；仅有 m3u8 时只能给直链用外部工具下），X 改结构则退化为提示；推广帖识别为启发式；「视频内嵌播放 / 默认停在 Following / 还原外链标题」为实验项、尽力而为。

## 设计与约束

- 单文件用户脚本、零运行时依赖，不转浏览器扩展、不加构建框架、不新增运行时 CDN；`node_modules/` 不入库。
- 视觉改动集中在单个 `<style>` + CSS 自定义属性 + `html` 状态类，不逐元素写内联样式；全局放大用 `#react-root { zoom }` 并做宽度反算防溢出；列宽给主列祖先链打 `.xui-wide-host` 解除包裹层 `max-width`，`main` 保留 100% 上限；弹窗/灯箱用 `--xui-inv` 反向缩放。
- 列宽祖先链用 `.xui-wide-host` 只加不删：`markWideAncestors` 绝不按计算样式 break、也不清理其它节点上的该类（否则路由过渡多个 `primaryColumn` 并存时会误删当前主列的类导致宽度被夹）；`resetInjected` 只清九宫格类/下载按钮，不碰 `.xui-wide-host` 与缩放变量。
- 设置面板为独立 Shadow DOM（`all: initial` 隔离），右下角胶囊 + 就地浮层（顶部标签页 + 内容区 + 底栏），即时生效、无保存按钮；面板字号用独立倍率 `--xui-ui-gs` 跟随全局，深浅色按 X 背景亮度自动适配。
- 每个功能模块 `try/catch` 降级，单模块失效不影响其它；下载仅在用户点击时经 `GM_download` 向 X 的 CDN 取该媒体文件本身，无其它网络请求。
- 公开仓隐私：`@namespace` 为中性 `zoodle-scripts/x-ui-enhancer`；源码不含个人路径 / 账号 / WorkHub 字样；不使用 `WebSocket` / `eval` / 动态构造函数。网络侧仅「流式视频直链下载」会**被动旁听**页面已有的 `fetch`/`XMLHttpRequest`（`__xuiHooked` 幂等、只 `clone()` 旁读 GraphQL、不改原请求与返回、失败静默、不上报），且只读 X 返回的 `video_info.variants`。

## 待办

- 真机逐项核对选择器命中：推广帖识别、趋势栏 / 推荐模块 / Grok·Calls·Money / 浏览量 / 顶栏 / 时间线边框 / 搜索栏的隐藏。
- 真机确认列宽 600–1400 滑块明显改变主列宽度、无横向溢出、字号放大后换行正常；拖动时看「宽度与布局 → 列宽诊断」的实际 px / 窗口上限 / 限制祖先；确认胶囊拖动/隐藏/记忆位置、面板展开状态、脚本菜单入口可用。
- 真机确认新面板：顶部标签滚动、搜索与「含匹配」、改动徽标与 ↺ 复原、恢复分类/全局重置确认、面板字号随全局缩放、<560 两行布局、深色对比度。
- 真机重点验缩放副作用修复：放大后点开大图/推文详情，评论区是否完整、弹窗是否回到 1:1；确认弹窗文字不放大是否可接受。
- 真机确认多图：1–2 张保持 X 原生（不再套宫格/黑底）、3/4/5–9 张布局、三方案切换均铺满无黑边、超 9 张「+N」展开、图片点击仍开原生大图、下载按钮不干扰。核对下载按钮注入。
- 真机重点验 v0.2.4 视频直链：点开推文详情/时间线视频后点下载，blob 视频能取到 mp4 直链下载；仅 m3u8 时出现直链+复制框；确认 hook 不影响原视频播放与页面其它请求（GraphQL 结构以真实响应为准）。
- 真机重点验 v0.2.4 路由往返：时间线→详情→返回，时间线正常渲染、不空白、滚动与列宽/缩放正常；反复往返多次仍稳定。
- 真机重点验 v0.2.7 列宽/缩放：拖列宽滑块主列立即变宽/变窄（含大屏与右侧栏开启场景）；从详情返回时间线后再拖，宽度与字号仍生效；列宽诊断读数随拖动变化且能正确报出 `max-width` / `width` 限制来源；多图 `compact` 与 `grid` 视觉区分明显。

