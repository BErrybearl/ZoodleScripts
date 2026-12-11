# X 界面优化 · X UI Enhancer

把 X（`x.com` / `twitter.com`）刷得更清楚、更干净、更好用：放大字号、加宽时间线、三大去噪、媒体一键下载，一个脚本顶掉 Minimal Twitter / Control Panel / 媒体下载等多个插件。当前版本 **0.2.1**。

## 一键安装

安装 Tampermonkey 或 Violentmonkey 后，打开下面的 Raw 直链，在脚本管理器的安装页确认保存即可：

<https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js>

脚本只有单个文件，`@run-at document-start`、`@noframes`，不加载外部资源、不采集数据。已经装过旧版的，替换原脚本，避免重复安装。

## 自动更新

脚本头部声明了 `@updateURL` 与 `@downloadURL`，两者都指向上面的 Raw 直链。脚本管理器会按自己的周期（Tampermonkey 默认约每天一次）读取该地址的元数据，比对 `@version`，只有版本号变大才下载更新。发版时同步修改脚本头部 `@version` 与脚本内 `const VERSION`，并更新根 `README.md` 总表，否则会出现“管理器认为已更新、面板仍显示旧版”的分裂。

## 功能

### 阅读与宽度
- **全局字号倍率** 100–160%（默认 115%），作用于整个界面；`Alt+↑` / `Alt+↓` 实时增减；时间线 / 侧栏 / 通知 / 弹窗四区块可单独覆盖（默认跟随全局）。
- **时间线主列宽度** 600–1200px（默认 900），真正撑开主列（同时解除父级/外层容器的 `max-width` 钳制），自动居中；随字号缩放按倍率做宽度补偿，窗口过窄时自动收敛，避免横向溢出。
- **行高** 1.3–1.8（默认 1.5）＋「正文略加粗」开关。
- **媒体自适应**：图片 / 视频跟随主列，放大后不溢出、不裁切。

### 三大去噪（全部默认关闭）
- **推广 / 广告**：隐藏推广帖（识别 `Ad` / `Promoted` / `推广` 标签或 “Ad from …” 文案）；阻止广告外链跳转、改为内嵌播放；隐藏带外链的广告视频帖（更激进）。
- **页面杂物**：隐藏右侧趋势栏 / 「Who to follow · 为你推荐」模块 / 浏览量等虚荣数字 / Grok·Calls·Money 入口 / 搜索栏（谨慎）。
- **布局精简**：隐藏吸顶顶栏；去时间线边框；**实验项（默认关）**：视频内嵌播放、默认停在 Following、还原外链标题。

### 媒体下载（默认显示下载按钮）
- 每条推文的图片 / 视频角落有低调的小下载按钮（悬停显示，不干扰原点击 / 全屏）。
- 图片下载**原图**（`name=small|medium|...` 改为 `name=orig`）；组图每张都有按钮，另有「全部下载」。
- 视频 / GIF：解析该推文可下载的 mp4 源下载；流式 MSE 视频（`<video src="blob:…">`）受保护无法直取，会提示降级。
- 文件名 `用户名_推文ID_序号.扩展名`，可在设置里加自定义前缀。

## 设置面板

右下角齿轮 ⚙ 打开（大号、高对比、可拖动：拖动即移动、单击打开面板、记住位置；可在「⑤ 高级 → 恢复按钮位置」或脚本管理器菜单「恢复设置按钮位置」复位；脚本管理器菜单也有「打开设置」），分 5 组、顶部有搜索过滤框：

| 组 | 内容 |
|---|---|
| ① 阅读 | 全局字号 / 分区块覆盖 / 行高 / 正文加粗 |
| ② 宽度 | 时间线主列宽度 |
| ③ 去噪 | 推广广告 3 项 / 页面杂物 5 项 / 布局精简 5 项 |
| ④ 下载 | 显示下载按钮 / 文件名前缀 |
| ⑤ 高级 | 自定义 CSS 兜底 / 重置 / 导出 / 导入 / 恢复按钮位置 |

改动实时生效，全部设置用 `GM_setValue/GM_getValue` 持久化；导出 / 导入为完整 JSON（纯本地生成，不联网）。

## 隐私与安全

- 单文件、零外部依赖、无 CDN；不采集、不上报；设置只存本机。
- 不使用 `fetch` / `XMLHttpRequest` / `WebSocket` / `eval` / `new Function`。
- 联网仅限下载：只有点击下载按钮时，才通过 `GM_download` 向 X 的 CDN（`pbs.twimg.com` / `video.twimg.com`）请求该媒体文件本身；无任何其它网络请求。
- 除主动开启的「隐藏」开关（仅 `display:none`）外，不删除 DOM 节点。

## 已知限制

- **未做真机逐项验证**：X 前端结构改动频繁，某功能不生效多半是选择器需要更新。主锚点：`#react-root`、`[data-testid="primaryColumn"/"sidebarColumn"/"tweetText"/"TopBarContainer"/"tweetPhoto"/"videoPlayer"/"videoComponent"/"User-Name"]`、`[role="group"]`、`[role="dialog"]`。
- **视频下载**：X 大量视频走 MSE（`<video src="blob:">`）取不到 mp4，会降级并提示；能取到 progressive mp4 的才可下。
- **推广帖识别**为启发式（靠标签短文本与 “Ad from …” 文案），可能漏判或极少数误判；默认关闭。
- **实验项**（视频内嵌播放 / 默认停在 Following / 还原外链标题）为尽力而为，可能不生效或能力有限（「还原标题」无网络请求下只能展示链接原文），失败会降级、不影响其它功能；默认全关。
- **全局 `zoom`** 是等比缩放（字号放大依赖它），个别固定定位浮层在少数浏览器上可能轻微错位；Firefox 需较新版本。列宽已按倍率做补偿：窗口很窄时会被自动收敛以避免横向溢出，此时加宽效果受限。
- 依赖选择器的模块（推荐、Grok/Calls/Money、浏览量、去边框、搜索栏）随改版可能失效，各为独立开关、失效只影响自身。

## 开发与验证

脚本为单文件零运行时依赖；离线测试用仓库共享的 jsdom（固定版本，全程离线），不读写仓库外状态、不联网：

    npm run setup
    npm test                                          # 仓库汇总：跑各脚本测试并静态校验所有 *.user.js 元数据
    node x-ui-enhancer/tests/test-x-ui-enhancer.js    # 本脚本专属用例（113 项断言）

| 测试文件 | 检查范围 |
|---|---|
| `tests/test-x-ui-enhancer.js` | 元数据完整（name/namespace/version/author/match/run-at/grant/updateURL/downloadURL/noframes）、`@version` 与脚本内 `const VERSION` 一致、源码无个人路径/WorkHub/主动网络 API、jsdom 装载不抛错且注入样式与挂载宿主、公开接口 `window.__xuiEnhancer`、默认设置对象、`sanitize` 的范围钳制/布尔强制/缺省合并/分区覆盖/gearPos 位置、v0.2.1 结构特征（列宽联动 `xui-wide-host` / 可拖动按钮 / `GM_registerMenuCommand`）、`clampNum`/`computeColWidth`（列宽反算）/`origImage`/`extFromUrl`/`safeName`/`buildName` 等纯逻辑 |

本套件共 **113 项断言**，任一失败即以退出码 1 结束。用例不模拟完整 X 页面 DOM，真实页面上的选择器命中、下载与去噪效果仍需在浏览器里装好后核对。

## 更新日志

- **0.2.1** —— 修复真机反馈：① 列宽真正生效（同时解除主列父级/外层容器的 `max-width` 钳制，按字号倍率对宽度补偿、窗口过窄自动收敛，解决“字号大、列窄 → 显示异常”）；② 设置按钮加大到 52px、高对比配色并加 tooltip「X 界面设置」；③ 设置按钮可拖动、记住位置（`GM_setValue`）、窗口变小时保持可见、可恢复默认，并新增脚本菜单入口（打开设置 / 恢复设置按钮位置）。字号缩放方式不变（保留整页 `zoom`）。测试 113 项断言。
- **0.2.0** —— 合并去噪（推广 / 页面杂物 / 布局精简 3 组 13 开关）与媒体下载、设置面板扩为 5 组 + 搜索过滤、自定义 CSS 兜底。
