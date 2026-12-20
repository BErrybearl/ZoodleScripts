# X 界面优化 · X UI Enhancer

把 X（`x.com` / `twitter.com`）刷得更清楚、更干净、更好用：放大字号、加宽时间线、三大去噪、多图九宫格、媒体一键下载（含流式视频直链）、推文截图一键分享，一个脚本顶掉 Minimal Twitter / Control Panel / 媒体下载等多个插件。当前版本 **0.5.3**。

## 一键安装

安装 Tampermonkey 或 Violentmonkey 后，打开下面的 Raw 直链，在脚本管理器的安装页确认保存即可：

<https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js>

脚本只有单个文件，`@run-at document-start`、`@noframes`，不加载外部资源、不采集数据。已经装过旧版的，替换原脚本，避免重复安装。

## 自动更新

脚本头部声明了 `@updateURL` 与 `@downloadURL`，两者都指向上面的 Raw 直链。脚本管理器会按自己的周期（Tampermonkey 默认约每天一次）读取该地址的元数据，比对 `@version`，只有版本号变大才下载更新。发版时同步修改脚本头部 `@version` 与脚本内 `const VERSION`，并更新根 `README.md` 总表，否则会出现“管理器认为已更新、面板仍显示旧版”的分裂。

## 功能

### 阅读与宽度
- **全局字号倍率** 85–150%（默认 115%），作用于整个界面；`Alt+↑` / `Alt+↓` 实时增减；时间线 / 侧栏 / 通知 / 弹窗四区块可单独覆盖（默认跟随全局，未覆盖时滑块置灰并显示「跟随全局 X%」）；字号下方另有 **100% / 115% / 130%** 快捷档位。
- **时间线主列宽度** 600–1400px（默认 900），快捷档位 **原版 600 / 舒适 750 / 宽屏 900 / 广角 1100 / 超宽 1300**，也可用 `Alt+[` / `Alt+]` 逐档切换；真正撑开主列（只解除主列到 `main` 之间各层包裹的 `max-width` 与固定像素 `width` 钳制，`main` 自身以 100% 为上限，避免横向溢出），按字号缩放做宽度补偿；同时按窗口实际可用宽度自动收敛（只量 `header[role="banner"]` 内的 `nav` 实际宽并封顶，不误扣大屏 header 的居中留白）。v0.2.7 起：主列用 `flex: 0 0 auto` 禁止被 flex 压缩；CSS `!important` + `primaryColumn` 内联 `!important` 双保险，并由 MutationObserver 监听所有主列（多主列并存时全覆盖）及祖先的 `style/class`，X 重写后自动压回；设置面板「宽度与布局 → 列宽诊断」实时显示实际 px 与限制来源（区分 `max-width` 与固定 `width` 两种限制），面板关闭时不测量（不做无谓重排）。
- **行高** 1.3–1.8（默认 1.5）＋「正文略加粗」开关。
- **操作栏随列宽等比拉开**：解除 X 原生 `[role="group"]` 的 425px 上限，回复 / 转推 / 点赞 / 浏览量 / 书签 / 分享按钮按列宽等比例分布；主列顶栏与卡片容器也不再被 425/600 上限夹住。隐藏右侧栏后主列自动居中。
- **媒体自适应**：图片 / 视频跟随主列，放大后不溢出；单张竖长图用 `max-height:75vh` 限高（不再全局强制 `contain` 改坏 1–2 张原生图的比例）。
- **弹层与弹窗缩放分两层**：X 的分享菜单 / `...` 菜单 / 悬停卡都渲染在 `#layers` 里，而 X 用 `getBoundingClientRect()` 拿到的是 `#react-root` 已 `zoom` 后的视口坐标，所以**反向缩放上移到 `#layers` 本身**（`zoom: 1/倍率` + `width:100vw`），弹层不再整体偏移。弹窗倍率单独由 `--xui-dlg-zoom` 控制：`#layers` 内的灯箱 / 详情只吃该值，`#react-root` 内其余弹窗再乘一次反向缩放，所以「弹窗 / 详情」覆盖开关真正生效（旧的 `html.xui-ov-modal` 规则与它互相压死，已删除）。

### 多图九宫格（默认开启，可单独关）
- 按张数自动重排：**1–2 张保持 X 原生布局（不套宫格）**；3 张左大右两小；4 张 2×2；5–9 张 3×3 九宫格。
- 三种方案：**九宫格**（`cover` 铺满，`gap:2px`，默认）/ **大图优先**（首图大 + 缩略条）/ **紧凑封面**（`gap:1px`、圆角 12px、`16:9` 横向比例，比标准九宫格更紧凑，仍为 `cover`）；三种方案都铺满格子，容器透明，不再出现黑底黑边（letterbox）。
- 超过 9 张先铺满 9 格，第 9 格显示「+N」，点击展开全部；点图仍走 X 原生大图；图片角落的下载按钮照常可用。
- 只对图片共同包裹层打标重排，不改动 X 的点击与灯箱逻辑；识别不到的结构保持原样（`try/catch` 自动降级）。

### 三大去噪（全部默认关闭）
- **推广 / 广告**：隐藏推广帖（识别 `Ad` / `Promoted` / `推广` 标签或 “Ad from …” 文案；昵称/句柄在链接内的真实用户不会被误判）；阻止广告外链跳转、改为内嵌播放；隐藏带外链的广告视频帖（更激进）。
- **页面杂物**：隐藏整个右侧栏（趋势 / 推荐 / 侧栏搜索，隐藏后主列自动居中、可用宽度更大）/ 「Who to follow · 为你推荐」模块 / 浏览量等虚荣数字 / Grok·Calls·Money 入口（只匹配 `/i/grok` 精确路径，不再误伤带 grok 字样的普通链接）/ 搜索栏（谨慎）。
- **布局精简**：取消顶栏吸顶（`position:static`，保留导航与返回键，不再整块隐藏）；去时间线边框；**实验项（默认关）**：视频内嵌播放（点视频区域原地播放 / 暂停，不跳详情）、默认停在 Following（`/` 与 `/home` 都生效）、显示卡片链接地址（只给真正的外链卡片追加 `t.co` 原文，可断行，不会重复追加）。

### 媒体下载（默认显示下载按钮）
- 每条推文的图片 / 视频角落有低调的小下载按钮：尺寸随列宽在 32–44px 间比例化，深色毛玻璃底 + 内描边，亮暗图都有对比度；**静止态 `pointer-events:none`（不再有挡住大图点击的隐形热区）**，悬停 / 键盘聚焦 / 触屏常驻时出现；下载中 / 成功 / 失败三态用 `data-state` 变色（绿 `#00ba7c` / 红 `#f4212e`，1.2s 后复原），反馈来自 `GM_download` 的 `onload` / `onerror` / `ontimeout`。
- 只统计**推文本体**的媒体：引用推文与外链卡片（`card.wrapper` / `role="link"`）里的图片不再被算进主推文，「全部下载」与下载按钮也优先插在回复按钮所在的操作栏里。
- 图片下载**原图**（仅对 `pbs/video.twimg.com` 把 `name=small|medium|...` 改为 `name=orig`，`data:` / `blob:` / 其它镜像 URL 保持原样）；组图每张都有按钮，另有「全部下载」（带并发防连点锁；图片 + HLS 混合推文下完图片后若视频只有 m3u8，会自动弹出复制框）。
- **操作栏复制按钮（默认关）**：开启后推文操作栏多一个 X 原生风格的无边框图标按钮，单击复制纯净链接（去掉 `?s=…&t=…`），`Shift+单击`复制 Markdown 引用（`> 正文` + `> — @用户 (链接)`）。
- **推文截图一键分享（默认开）**：推文操作栏多一个相机图标按钮（`.xui-shot-btn`，X 原生 ghost 风格），单击将当前推文渲染为 2x Retina 高清 PNG 卡片并复制到剪贴板（可直接粘贴分享），`Shift+单击`直接保存 PNG（文件名 `用户名_推文ID_card.png`）；按钮带 `busy / done / fail` 三态反馈。卡片用纯 Canvas 2D 本地绘制（昵称、handle、时间、正文、原推文自己的图片/视频封面、引用推文、互动统计与底部水印，跟随 light / dim / lights 三态主题），不依赖任何外部库或 CDN。即使关闭「媒体下载按钮」，只要截图或复制按钮开启，操作栏按钮仍会正常挂载。
- **视频直链下载（默认开启，可单独关）**：被动旁听页面已有的 `fetch` / `XMLHttpRequest`，只读取 X 返回的 GraphQL（TweetDetail / TweetResultByRestId / 时间线等）里的 `media.video_info.variants`，取**最高码率 mp4 直链**用 `GM_download` 下载，从而解决原来 `<video src="blob:…">`（MSE 流式）无法直取的问题。仅有 `m3u8` 时，给出 m3u8 直链 + 复制按钮，并提示用 ffmpeg / Gopeed / N_m3u8DL-RE 等外部工具下载（HLS 无法经 `GM_download` 直接下）。
- hook 幂等、失败静默、绝不改变原请求与返回；不改动原始视频播放；关掉该开关时 fetch 直接透传（不 `clone()`、不读 body），只旁听 `status === 200` 且 `content-type` 为 JSON 的响应，兼容 `URL` 实例作为 fetch 入参。
- **不会下错视频**：按推文 ID 查缓存时，已知 ID 但没缓存就返回空（只用 DOM 上的 blob 提示重试），不再拿「全局唯一视频」兜底；同一推文有多段视频时按封面图里的媒体数字 ID（`ext_tw_video_thumb/…` / `amplify_video_thumb/…`）匹配对应 variant。视频直链缓存有 FIFO 上限（按推文 ID 300 条、按 media_key 400 个），长时间刷 X 不会持续涨内存。
- 文件名 `用户名_推文ID_序号.扩展名`，可在设置里加自定义前缀。

## 设置面板

右下角是**可拖动的胶囊按钮**「齿轮 设置」（X 原生蓝底胶囊 + 内联 SVG 齿轮，尺寸随字号倍率 0.85–1.5 等比缩放；拖动时轻微回缩、单击就地展开面板、记住位置；可在「高级 → 恢复按钮位置」或脚本菜单「恢复设置按钮位置」复位；「高级 → 隐藏胶囊按钮」或菜单「显示/隐藏设置按钮」可隐藏/恢复；菜单还有「打开设置」与「暂停 / 恢复脚本」）。

- 面板是**就地浮层**：贴胶囊展开、不遮全屏、不弹独立页；宽 `clamp(480px, 56vw, 560px)`、高 `min(80vh, 760px)`，内部独立滚动；`Esc`、右上 × 或点击面板外收起；**记住展开状态**（下次进入自动恢复）。
- 分类导航从左侧改为**顶部横向标签页**（阅读 / 宽度与布局 / 去噪 / 媒体与下载 / 高级），选中态用 X 原生风格底部 2px 强调条；默认展开「阅读」，并**记住上次停留的分类**（`lastCat`）。
- 顶部标题 + 搜索框；底栏左「恢复默认（当前分类 · N 项）」、右「快捷键提示 / 已自动保存 · 即时生效 / 导出设置 / 导入设置」。搜索无匹配时显示空状态与「清除搜索」按钮。
- **面板与全部控件跟随全局字号倍率**（Shadow DOM 内用 `--u: 1px × 倍率` 令牌，开关 40×22、关闭按钮 30px 正圆、诊断读数 11px、提示 12.5px 全部等比；面板宽 `clamp(480px, 56vw, 560px)`，150% 也不会顶出视口；胶囊 `z-index` 高于面板，不会被面板挡住）。
- **面板三态主题**：依次采样主列 / `#react-root` / `body` / `html` 的首个不透明背景，识别 X 的 light、dim（`#15202b`）、lights（纯黑）三套配色；面板与胶囊重叠时自动改到左侧或上方。
- 改动行左侧 2px 强调竖条、悬停出现 ↺ 单行复原；分类标签显示「改 N」；搜索跨 5 分类按名称与同义词过滤，命中行高亮、分类标「含匹配」，清空复原（纯 DOM 过滤）。拖动滑块时只做轻量预览（CSS 变量 / 主列宽 / 数值文本，rAF 合并、诊断 120ms 节流），松手才跑完整重扫描；设置保存 300ms 去抖并有 `beforeunload` 兜底。
- 批量操作（恢复当前分类 / 恢复全部 / 导入）都会二次确认；全局重置在「高级」，重置后保留当前面板展开状态。
- **快捷键**：`Alt+,` 开关面板、`Alt+[` / `Alt+]` 切换列宽档位、`Alt+↑` / `Alt+↓` 改字号、`Esc` 收起面板；输入框内打字或输入法组合中（`isComposing`）不抢键。
- **一键暂停（高级）**：临时移除 html 上全部 `xui-*` 类、`--xui-*` 变量、主列与祖先内联样式、下载 / 复制按钮、九宫格与注入样式本身，已保存的其它设置不动；菜单「暂停 / 恢复脚本」同样可切换。
- 窄屏（<560px）控件行改为标签一行、控件占满一行；只改布局，不删任何设置项。

## 隐私与安全

- 单文件、零外部依赖、无 CDN；不采集、不上报；设置只存本机。
- 不主动发起网络请求；唯一例外是「视频直链下载」会**被动旁听**页面已有的 `fetch` / `XMLHttpRequest`，只读 X 返回的 GraphQL 响应以取视频直链——不改动原请求、不改变其返回、不上报任何内容；且仅在点击下载时才向 CDN 取该文件本身。
- 不使用 `WebSocket` / `eval` / 动态构造函数等动态代码执行能力。
- 联网仅限用户点击时：点击下载按钮经 `GM_download` 向 X 的 CDN（`pbs.twimg.com` / `video.twimg.com`）请求该媒体文件本身；点击截图按钮时，脚本经 `GM_xmlhttpRequest`（`@grant`）**仅在此时**向 X CDN 拉取该推文的头像与媒体图 blob，用于本地 Canvas 合成截图，全部在本机完成、不上报任何内容；无其它网络请求。
- 除主动开启的「隐藏」开关（仅 `display:none`）外，不删除用户可见的 DOM 节点。

## 已知限制

- **未做真机逐项验证**：X 前端结构改动频繁，某功能不生效多半是选择器需要更新。主锚点：`#react-root`、`[data-testid="primaryColumn"/"sidebarColumn"/"tweetText"/"TopBarContainer"/"tweetPhoto"/"videoPlayer"/"videoComponent"/"User-Name"]`、`[role="group"]`、`[role="dialog"]`。
- **视频下载**：流式视频（`<video src="blob:…">`/MSE）依赖旁听到的 GraphQL 响应里的 `video_info.variants` 取直链——需要该推文的 GraphQL 响应已被页面加载（打开详情或已滚动经过时通常会加载）。若还没捕获到，会提示稍后重试或先打开推文详情；只有 m3u8 时给直链+复制，需外部工具下载。X 改版若换了响应结构，可能取不到直链而退化为提示。
- **路由往返**：从时间线点进推文详情再返回，脚本会先清掉注入物、给 React 一段安静期渲染后再幂等重应用，并触发一次 resize 让虚拟列表重新测量，避免返回后时间线空白；若某版本 React 结构差异较大仍出现异常，可在「高级 → 恢复全部默认」后刷新页面。
- **推广帖识别**为启发式（靠标签短文本与 “Ad from …” 文案；已跳过昵称/句柄所在链接内的文字），可能漏判或极少数误判；默认关闭。
- **暂停**只移除脚本注入的效果，不会刷新页面；恢复后重新应用当前设置并重扫一次 DOM，极端情况下若页面结构与保存状态不一致，刷新一次即可。
- **实验项**（视频内嵌播放 / 默认停在 Following / 显示卡片链接地址）为尽力而为，可能不生效或能力有限（「显示卡片链接地址」无网络请求下只能展示链接原文），失败会降级、不影响其它功能；默认全关。
- **全局 `zoom`** 是等比缩放（字号放大依赖它）。弹层（`#layers` 内的分享菜单 / `...` 菜单 / 悬停卡）靠 `#layers` 反向缩放回到 1:1 视口坐标；弹窗 / 灯箱（`[role="dialog"]`）默认也反向缩放到 1:1 以避免放大后内容被裁切，因此弹窗内文字不随全局放大（正文时间线仍放大）；在「阅读 → 弹窗 / 详情」里单独调倍率可让弹窗按需放大。`calc()` 形式的 `zoom` 与 `:not()` 内的复杂选择器需要较新版本浏览器（Edge / Chrome 105+、Firefox 126+）。
- **列宽** 600–1400px，按字号倍率补偿，并按窗口实际可用宽度自动收敛；窗口很窄或侧栏占用大时实际宽度会小于滑块值，属预期。真机上若仍不变，打开「宽度与布局 → 列宽诊断」看实际 px、窗口上限和限制来源（`max-width` 或固定 `width`），把该行内容反馈即可定位。
- **多图九宫格** 依赖 `data-testid="tweetPhoto"` 与图片共同包裹层的推断，X 改版后可能识别不到（此时保持原生布局、不报错）；1–2 张不介入；方案 2「大图优先」为近似布局，效果以真机为准。超过 9 张点「+N」展开后按单列方图排列，不再被压成扁条。
- 依赖选择器的模块（推荐、Grok/Calls/Money、浏览量、去边框、搜索栏）随改版可能失效，各为独立开关、失效只影响自身。

## 开发与验证

脚本为单文件零运行时依赖；离线测试用仓库共享的 jsdom（固定版本，全程离线），不读写仓库外状态、不联网：

    npm run setup
    npm test                                          # 仓库汇总：跑各脚本测试并静态校验所有 *.user.js 元数据
    node x-ui-enhancer/tests/test-x-ui-enhancer.js    # 本脚本专属用例（868 项断言）
    node x-ui-enhancer/tests/headless-colwidth.js     # 无头 Edge 列宽/多图实测（需本机 Edge，缺失自动跳过）

| 测试文件 | 检查范围 |
|---|---|
| `tests/test-x-ui-enhancer.js` | 元数据完整（name/namespace/version/author/match/run-at/grant/updateURL/downloadURL/noframes）、`@version` 与脚本内 `const VERSION` 一致、源码无个人路径/WorkHub/动态代码执行 API、网络旁听 hook 幂等标记与 clone 旁路、jsdom 装载不抛错且注入样式与挂载宿主、公开接口 `window.__xuiEnhancer`、默认设置对象、`sanitize` 的范围钳制/布尔强制/缺省合并/分区覆盖/gearPos/媒体方案、v0.2.3 结构特征（胶囊按钮、就地浮层、顶部标签页、分段控件、列宽 100% 上限、弹窗反向缩放、多图九宫格）、v0.2.4 视频直链解析（mock GraphQL 响应：最高码率 mp4、仅 m3u8→hls、唯一兜底、非法 JSON 静默）、路由往返重应用（注入物清理 + 幂等重打九宫格 + markWideAncestors 只加不删）、v0.2.5 列宽回归（拖列宽 `--xui-col` 立即生效且 `.xui-wide-host` 在位、resetInjected 与路由重应用后不被清回、两个 primaryColumn 并存时不误删原主列 `wide-host`）、v0.2.6 多图与列宽回归（2 图保持原生 / 3 图进宫格、默认方案 cover、容器透明、主列内联 !important 宽度与诊断读数）、v0.2.7 回归（多 `primaryColumn` 均写内联宽度与 flex `0 0 auto`、祖先固定 `width:990px` 解除为 `auto` 且 `!important`、大屏 header 居中留白不误扣 nav 封顶、compact 与 grid 样式区分、videoCache byTweet 300 / byKey 400 FIFO 淘汰、onRoute 连续调用清掉上一轮 4 个定时器、colLimiter 识别固定 `width` 与 `max-width` 限制并带属性名+像素值、多主列时 collectColDiag 选可见主列、面板关闭时不更新诊断行）、v0.2.8 回归（`#layers` 反向缩放与 `--xui-dlg-zoom` 弹窗倍率、操作栏解除 425px、`origImage` 不污染 `data:`/`blob:`/非 twimg URL、引用推文与外链卡片媒体排除、`tweetMeta` 优先 User-Name 链接、已知 ID 不串号 + poster 匹配 variant、`defaultFollowing` `/home` 生效、`inlineVideo` 原地播放、`hideTopBar` 只加类不改隐藏、三态主题识别、拖动预览不跑扫描而松手完整应用、chips 预设档位、`Alt+,` / `Alt+[` / `Alt+]` 快捷键与输入法守卫、`copyButtons` 纯净链接与 Markdown 引用、推文截图一键分享（`GM_xmlhttpRequest` 声明、`screenshotButton` 默认开与布尔强制、`extractTweetCardData` 提取昵称/handle/正文/排除引用图、`wrapCardLines` 中英文混排与换行/行数上限、`.xui-shot-btn` 操作栏注入/关闭移除及 `downloadButtons=false` 时仍挂载）、`paused` 暂停/恢复的类/变量/内联样式/注入物清理与恢复、`ensureStyle` 重建写入）、面板运行时抽查（胶囊开合、面板字号倍率、分类切换、搜索过滤/高亮/含匹配、改动标记与单行复原、恢复当前分类、四区块覆盖、记忆展开状态、隐藏胶囊、九宫格 4 图/12 图 +N 展开与关闭清除）、`clampNum`/`computeColWidth`（列宽反算）/`origImage`/`extFromUrl`/`safeName`/`buildName` 等纯逻辑 |

本套件共 **868 项断言**，任一失败即以退出码 1 结束。另有 `tests/headless-colwidth.js`：用本机无头 Edge 在 1920×1080、还原真实 X.com 布局结构（`header[role="banner"]` `flex-grow:1` 居中留白 + 实际 275px `nav`；`main > div` 固定 `width:990px`（无 `max-width`）> flex 行 `primaryColumn` + `sidebarColumn` 350px；`#react-root` 内另有 `#layers` 弹层容器与两种 `[role="dialog"]`）下实测：列宽 700→1200 时主列可视宽确实大幅变大（不被 990−350 夹死）、React 重写主列与祖先 style 后自动压回且祖先 `width:auto/max-width:none`、诊断能报出人为施加的 `max-width:800px` 与固定 `width:800px` 限制；并验证 2 图保持原生、3 图宫格 `cover` + 透明底 + `gap:2px`、切到 compact 后 `gap:1px`；v0.2.8 追加：`zoom:1.15` 下把分享菜单按按钮 `getBoundingClientRect()` 放进 `#layers`，实测菜单与按钮误差 ≤ 2px（当前实测 0.02px）、操作栏 `max-width` 变为 `none` 且宽度随列宽 700→1200 拉宽、弹窗倍率覆盖后 `#layers` 内 `zoom=1.2` 而 `#react-root` 内为 `1.2/1.15≈1.0435`、胶囊高度随字号 115%→140% 由 43.69px 等比增至 53.19px；v0.2.8 追加推文截图 Canvas 渲染 PNG 实测：`renderTweetCardCanvas` 返回真实 `<canvas>`，`width === 1376`、`height > 200`、`toDataURL('image/png')` 以 `data:image/png;base64,` 开头；v0.5.3 追加 4 张 GIF 横向轮播夹具实测（2×2 `rightGap=0px` / `bottomGap=0px`、翻页箭头 `.xui-mg-nav` 隐藏、`<video> object-fit=cover`、`videoComponent` min-width 0、实测宽 148px 不被 340px 撑爆、无横向溢出）；找不到 Edge 时打印 SKIP、不阻塞。用例不模拟完整 X 页面 DOM，真实页面上的选择器命中、下载与去噪效果仍需在浏览器里装好后核对。

## 更新日志

- **0.5.3** —— **多 GIF（及 GIF+图片 ≥3 项）正常进入九宫格，同时严守普通视频混排保护**：① 新增 `isGifBox(box)`（`videoPlayer` / `videoComponent` 且无 `[role="slider"]`，正向仅认 `tweet_video_thumb` / `tweet_video` URL、GIF `aria-label` 或叶子 `GIF` 文案（裸 `<video loop>` 不算），负向 `[role="slider"]` / 全屏按钮 / `ext_tw_video` / `amplify_video` 优先排除）与 `ownGridMedia(art)`，`mediaGroupFor` 改为基于照片 + GIF 媒体共同寻找最内层纯媒体容器；② 图文混排守卫收窄为仅拒绝非 GIF 视频节点（普通视频、带进度条视频仍保持原生降级）；③ 轮播翻页箭头按钮识别为 `.xui-mg-nav` 隐藏并在 `clearGridOn` / `clearMediaGrid` 同步清理，`.xui-mg-host` / `.xui-mg` 中和轮播 `overflow-x: auto|scroll` 与 `translateX` 位移；④ 九宫格内 GIF 媒体盒铺满格子（`.xui-mg-cell` 去边框 / 清位移，视频盒清零 340px `min-width` 与比例占位盒，`<video>` `cover`），不给 `tweetPhoto` / `videoPlayer` / `videoComponent` 写 `position: relative`；源码 **2,329 行**（不设硬性行数上限）。离线单测 **868/0**（全仓 **984/0**），无头 Edge CDP 全项 PASS（4 GIF 2×2 `rightGap=0px` / `bottomGap=0px` / 宽度 148px）。
- **0.5.2** —— **6 路 DeepSeek 并发复核与全面精修**：① **根治 4 图底部大空白（~350px）、右侧留白与偶发异常**：`mediaGroupFor` 改为定位包含全部照片的最内层纯媒体容器，新增 `.xui-mg-host` 清零外层 `padding-bottom` 比例占位盒、`.xui-mg-col`（`display: contents`）展平 2 列嵌套 flex、`.xui-mg-cell` 统一单图定尺，并清零 `[data-testid="tweetPhoto"] > div` 比例占位（严守零侵入红线，不给 `tweetPhoto` 写 `position: relative`）；② **操作栏按钮像素级齐平**：`.xui-act-tray` 与注入按钮统一 `20px` 行盒 + `::before` 负边距 34px 悬停光晕，不再撑高 X 原生 `[role="group"]` 导致 Grok 上浮，`SHOT_ICON` 纵向撑满至 `y=3.5..20.5` 与书签/分享齐平；③ **7 项后台 Bug 修复**：修正 `onMediaPointerOver` 移出时取消/调度隐藏顺序、完善 `hideFloatDl` 在切后台/路由切换/节点脱离时的状态与定时器清理、后台标签页 `handleDomMutations` 节流（`hiddenDirty`）、`upgradePhotoQuality` 改 `WeakMap` 支持复用与失败重试 + 8s 超时 + 500 上限、`exportJson` 延迟 4s 释放 URL、`importJson` 同步面板/分类状态、`routeRechecks` 全生命周期清理与暂停守卫；④ **核心性能修复与安全精简**：移除 `COMBINED_QUERY` 的 `[role="group"]` 与无条件删 `xuiActSig` 恢复操作栏签名短路，`wideDirty` 与 `fullCss()` 记忆化、指针热路径零分配、`resize` rAF 合帧、`hadGrid` 短路，并清理死代码/合并重复 helper，源码从 2,347 行压回 **2,253 行**（≤2,300 行门禁）。离线单测 **846/0**（全仓 **962/0**），无头 Edge CDP 全项 PASS（4 图 `rightGap=0px` / `bottomGap=0px`、操作栏 `groupH=20px` 中心偏差 `0px`）。
- **0.5.1** —— **彻底修复搜索页（`/search`）与用户主页（`/<handle>`）部分功能失效**：① 路由比较升级为 `pathname + search + hash` 并补 `reconcileRoute()` 异步复查（150ms/400ms，零合成 `resize`、不拆注入物）与 `html.xui-route-search` 状态类；② `markWideAncestors()` 解除 `depth < 8` 截断并保护含 `primaryColumn` 的公共父行不被打 `.xui-sidebar-host`；③ `/search` 下 `hideTrends` 保留右侧搜索筛选栏、`hideSearchBar` 不藏主列搜索框、`noTimelineBorder` 补 `cellInnerDiv > div`；④ 增量观察器 `COMBINED_QUERY` 补 `sidebarColumn`/`[role="group"]`、溢出分支补跑布局同步、观察目标脱离自动重建、`syncActionButtonForArticle` 缓存命中前校验按钮在位；⑤ 媒体 Tab（`/<handle>/media`、`/search?f=media`）无 `article` 的媒体格支持悬停浮动下载按钮 `.xui-float-dl` 与 `tweetMeta` 状态链接解析；⑥ 补齐用户主页资料头/关注数/顶栏 `h2`、搜索页 `SearchBox input`/`UserCell`/空状态字号缩放，并将 `[role="tab"]` zoom 收窄到内部 `span`。源码 **2,347 行**，离线单测 **810/0**（全仓 **926/0**），无头 Edge CDP 全项 PASS。
- **0.5.0** —— **7 路 DeepSeek + GLM 并发复核与架构级零侵入打磨**：① **媒体 DOM 零侵入（根治视频变窄、控件重叠与混排空白）**：彻底废除媒体盒 `:where(...){position:relative}`、`.xui-dl-anchor` 及向 `tweetPhoto/videoPlayer/videoComponent` 内部 `appendChild` 按钮的做法，升级为 Shadow DOM 内的**单一浮动下载按钮 `.xui-float-dl`**（悬停时定位右上角、移出/滚动/全屏隐藏、零 `getComputedStyle`、零隐形合成层）；② **视频显示与全屏根治**：删除导致上下黑边的 `<video> max-height: 75vh !important`，宽列单视频保底 `min-width: 340px` 防压成窄条，补齐 `:fullscreen` / `:-webkit-full-screen` 外壳与 `<video>` 完整规则；③ **图文混排空白根治**：彻底删除易误藏视频占位的 `.xui-mg-other`，容器含视频或非照片子节点直接降级回 X 原生布局，切换容器先清文章内旧 `.xui-mg`，`OWN_CLASSES` 移除 `xui-mg-*`，`upgradePhotoQuality` 改 `new Image()` 预加载成功后再静默替换；④ **零 CSS `:has()` 与全热路径提速**：以 `.xui-act-group` / `.xui-sidebar-host` 彻底消灭 `:has()`，合并多重 `:not()`，修复 `setupDomObserver` 双观察、`flushAddedNodes` 合并查询、`syncActionButtonForArticle` 签名缓存、`persistApply` 按字段跳过 `scanDynamic`、`walkGraphql` 并行栈 + 跳过非媒体请求、Canvas 文本换行 O(L)/O(log L)；⑤ **9 项边界漏洞清零**（无正文引用推文截图、Unicode 码点切分防 emoji 乱码、空搜索框 Esc 关面板、暂停态网络/路由完全静默、`.m3u8` 走 HLS 提示、切分类/搜索刷新列宽诊断、空文档 `ensureStyle` 容错、`tweetLink` 剥离媒体后缀、局部 tab 触发 `defaultFollowing`）。源码 **2,296 行**（≤2,300 门禁），离线单测 **779/0**（全仓 **895/0**），无头 Edge CDP 全项 PASS。
- **0.4.0** —— **架构级重铸（代码砍半至 2,246 行、100% 保留功能、性能数量级跃升）**：① 现代 ES2020+ 架构分层提纯（配置 Schema / 样式引擎 / 布局主题 / 网络与下载 / Canvas 截图 / 增量 DOM / 声明式面板 / 路由），源码由 4,500 行净减 50.1% 至 **2,246 行**，全部设置键与 `STORE_KEY` 100% 向下兼容；② Shadow DOM 设置面板改为声明式单分发器 + 根节点单一事件委托（替代 60+ 独立监听器）+ 控件引用缓存 `rowMap`；③ 增量 DOM 队列改 `Set` O(1) 去重（消除 O(n²) `indexOf`），GraphQL 拦截改 `video_info` 预筛 + 显式迭代栈跳过非媒体子树；④ 离线单测升级至 **729** 项全绿（全仓 **845/0**），新增体积门禁（≤2,300 行）、500KB 预筛与 100 次 `apply()` 性能基准、`.xui-act-tray` 与 `upgradePhotoQuality`、损坏 JSON / 空 DOM 边界回归；无头 Edge CDP 全项 PASS。
- **0.3.1** —— **操作栏紧凑托盘 + 多图限高与自动升清**：① 新增 `.xui-act-tray` 单一 flex 托盘将「复制 / 截图 / 全部」收拢为一体，不再被 X 操作栏 `justify-content: space-between` 撕开空白；图标统一 X 原生标准 `18.75px`、按钮统一 `34px` 高与垂直居中，「全部下载」精简为紧凑 `↓ 全部`；② `.xui-mg` 新增最大高度上限 `min(560px, 68vh)`（4 图改 `16/10`，展开 >9 图时解除），宽列下不再拉长推文；③ 宽列多图自动把 X 下发的 `240x240` / `360x360` / `small` 低清缩略图升清为 `name=medium`（同步 `img.src` 与 `background-image`），解决多图聊天截图发糊。
- **0.3.0** —— **11 路多模型（GLM / MiniMax / DeepSeek）全面复核与深度修订**：① **根治单图塌陷 / 全屏视频 / 图文混排 / 操作栏按钮错位**：删除媒体盒无条件 `position: relative !important`，改为零特异性 `:where(...) { position: relative; }` + 仅 `static` 节点加 `.xui-dl-anchor`；视频 `max-height: 75vh` 限定非全屏并显式加 `:fullscreen` 还原与隐藏下载按钮；单图复用早退前主动清残留 `.xui-mg`；混排排除扩至 `videoComponent`/`<video>` 且 `.xui-mg-other` 保护媒体子元素；`ownMediaIn` 去除媒体框嵌套重复；操作栏 `[role="group"]` 收窄为 `:has([data-testid="reply"])`，`.xui-shot-btn`/`.xui-copy-btn`/`.xui-dl-all` 补 `align-self: center !important`，相机图标改为与 X 原生一致的线性描边与浅灰配色。② **排版与字号缩放加固**：排除嵌套 `[dir="auto"]` 二次 `zoom` 叠乘，补齐个人简介 / Tab / 发帖框 / 左侧导航缩放，统一弹窗默认 100% 文案与行为，修好隐藏侧栏后主列居中。③ **运行时、下载截图与去噪打磨**：增量观察器覆盖 `#layers`、既有 `article` 内部重渲染与 200 队列溢出全量兜底；修 `measureNavWidth` 首屏锁死 0、后台冷启动恢复、`patchHistory` 异常保护、`onRoute` 尾部合并、`teardownPaused` 不误删 X 原生内联样式、Shadow DOM `composedPath` 快捷键守卫、`cycleColPreset` 上边界与胶囊拖拽消抖；GraphQL 拦截加 `video_info` 字符串预筛与 `fetch` 隔离世界同步 clone；推文截图改原图/400px 头像并保留 emoji；下线脆弱的 `restoreExternalTitles` 与死类 `xui-inline-video`，去噪页新增「清爽模式 / 极简模式」预设，HLS 提示框新增「复制 ffmpeg 命令」。离线单测 **705** 项全绿（全仓 821/0），无头 Edge CDP 实测 PASS（含单图 270px 不塌陷、全屏 `max-height=none`、混排不进宫格、操作栏垂直居中偏差 `0.01px`、嵌套 `[dir="auto"]` 不叠乘）。
- **0.2.9** —— **根治虚拟列表白屏、向下滑动白块与返回主页过度刷新**：① 彻底删除 `#react-root`、`#layers`、`primaryColumn`、`sidebarColumn` 等容器级 CSS `zoom`（消除 Chromium 128+ 标准化 `zoom` 下 `scrollY/innerHeight` 与 X 虚拟列表 `translateY` 坐标失配导致的下滑白块与整屏变白），字号缩放改为纯内容叶级变量（`--xui-fs-main` / `--xui-fs-sidebar` / `--xui-fs-modal` / `--xui-gs`），列宽直接走视觉 CSS px 不再反算 `zoom`，弹层天然 1:1 零偏移；② 彻底瘦身 `onRoute()`：删除 `nudgeResize()`（零合成 `resize`）、路由不再暴力 `resetInjected()` 拆 DOM、删除 4 次定时 `apply()` 链与 `didDefaultFollowing` 重置，`patchHistory()` 异步化 + 80ms 去重，消除返回主时间流“白一下重载感”；③ 消除滚动期高频回流：移除 `setInterval(4000)`、`colObserver` 60ms 自激循环和 8 层祖先内联样式写回，`apply()` 根变量/类 diff 缓存、`availableColWidth()` 缓存导航宽度、`domObserver` 改为 `addedNodes` 增量队列 + rAF 合并、`addDownloadButtons()` 零 `getComputedStyle`、`applyMediaGrid()` 签名缓存、移除 `tweetPhoto img { max-height: 75vh }` 留白隐患。离线测试 **593** 项断言全绿（全仓 709/0），无头 Edge 实测 PASS（容器 `zoom=1`、分享菜单 `dx=0px, dy=0px`、`onRoute` 零 `resize` 且保留注入物）。
- **0.2.8** —— ① **P0 真机反馈修复**：`#layers` 承担反向缩放（`zoom` + `width:100vw`），修分享菜单 / `...` 菜单 / 悬停卡整体偏移；弹窗倍率改由 `--xui-dlg-zoom` 驱动（`#layers` 内只吃该值、`#react-root` 内其余弹窗乘反向缩放），删掉与之互压的 `html.xui-ov-modal` 规则，弹窗倍率滑块真正生效；推文操作栏解除 X 原生 425px 上限随列宽等比拉开，顶栏与卡片容器同样解钳；删掉 `tweetPhoto` 上全局强制的 `height:auto/object-fit:contain`，改 `max-height:75vh`；隐藏右侧栏后主列居中。② **等比缩放与视觉打磨**：Shadow DOM 引入 `--u: 1px × 倍率`，胶囊 38u 高 + X 原生蓝 + 内联 SVG 齿轮 + 拖动轻微回缩 + `z-index` 高于面板，开关 / 关闭按钮 / 诊断读数 / 提示全部等比；操作栏「全部下载」改为无边框 ghost 胶囊（em 等比）、媒体下载按钮尺寸随列宽 32–44px、毛玻璃底 + 内描边、内联 SVG、静止态 `pointer-events:none`（修隐形热区）、触屏常驻，并由 `GM_download` 的 `onload/onerror/ontimeout` 驱动 `busy/done/fail` 三态。③ **多模型审查确凿 Bug**：引用推文与外链卡片媒体不再算进主推文（`ownMediaBoxes`/`ownPhotos`），「全部下载」与复制按钮插进回复按钮所在操作栏；`tweetMeta` 优先 User-Name 内的推文链接；`resolveVideoFromCache` 已知 ID 未命中直接返回空（不再跨推文兜底下错视频），多段视频按 poster 媒体 ID 匹配 variant；`downloadAll` 加并发锁、图片 + HLS 混合自动弹 m3u8 复制框；`origImage` 只改 twimg 地址；网络 hook 关闭时纯透传、只读 200 + JSON、兼容 `URL` 实例，XHR `load` 加 `once` 与状态判断。④ **去噪与实验项**：`inlineVideo` 补齐真实实现（原地播放/暂停）、`defaultFollowing` 支持 `/home`、`hideTopBar` 改为「取消顶栏吸顶」保留导航、`hideGrokCallsMoney` 收窄选择器、`isPromoted` 跳过链接内昵称、外链地址只追加给真卡片并可断行。⑤ **九宫格与运行时**：早退路径先清旧宫格、`+N` 展开不再压成扁条、保护有文本/语义的直接子元素；`ensureStyle` 重建重置 `lastCss`、`ensureHost` 补挂 UI 且 `mountUi` 防重复绑、`patchHistory` 优先 `unsafeWindow.history` 且只在 pathname 变化时走完整路由、`resetInjected` 关闭旧 HLS 框；拖动滑块改 rAF 预览（诊断 120ms 节流、保存 300ms 去抖 + `beforeunload` 兜底）、MutationObserver 只挂 `main/#react-root` + 250ms 防抖 + 自触发守卫、`document.hidden` 时跳过与 4s 降频、可见时补一次。⑥ **新功能与面板**：列宽 / 字号快捷档位 chips、操作栏复制纯净链接 / Markdown 引用（默认关）、一键暂停（高级开关 + 菜单项）、记住上次分类 `lastCat`、标签选中态改底部 2px 指示条、搜索空状态与「清除搜索」、重置保留面板展开态、面板三态主题（light/dim/lights）、面板避让胶囊、`Alt+,` / `Alt+[` / `Alt+]` 快捷键与输入法守卫、底栏快捷键提示。新增「推文截图一键分享」（默认开）：操作栏相机图标按钮，单击复制高清 PNG 到剪贴板、`Shift+单击`保存 PNG，纯 Canvas 2D 本地渲染（三态主题 / 引用推文 / 媒体网格 / 互动统计 / 水印），仅在点击时经 `GM_xmlhttpRequest` 向 X CDN 拉取该推文头像/媒体图，不上报；设置面板「媒体与下载」新增 `screenshotButton` 开关。测试 549 项断言；无头 Edge 追加 `#layers` 菜单对齐（误差 0.02px）、操作栏拉宽、弹窗倍率覆盖、胶囊等比缩放、推文截图 Canvas PNG 生成（1376 宽）五项实测。
- **0.2.7** —— ① **彻底修真机列宽不生效**（叠加修复 5 个缺陷）：主列改 `flex: 0 0 auto` 禁止在有限宽度的 flex 行里被压缩；`.xui-wide-host` 与内联样式对主列到 `main` 之间的祖先同时解除固定像素 `width`（真实 X 的 `main > div` 常用 `width:990px` 而非 `max-width`），补 `primaryColumn > div > div { max-width:none }`；`availableColWidth` 改为优先量 `header[role="banner"] nav` 实际宽度并封顶（不再把大屏 header 的居中留白当导航宽度扣掉）；多 `primaryColumn` 并存时全部处理（标记/内联/观察器/诊断，诊断优先取可见主列）；`scheduleColSync` 同步更新 `--xui-col` 并无条件幂等重压祖先（React 只改祖先 style 也能压回）；`colLimiter` 兼查固定 `width` 与 `max-width` 并记录属性名与像素值。② **性能/稳定性/交互**：面板关闭或诊断行不可见时不做 DOM 测量（不再每 1.5s 强制重排）；`onRoute` 记录并清理上一轮定时器，快速连点路由不互相打架；`videoCache` 加 FIFO 上限（byTweet 300 / byKey 400）；`compact` 方案改为 `gap:1px` + `12px` 圆角 + `16:9`，与标准九宫格（`gap:2px`）明确区分，并修正注释 `grid=九宫格 cover`；`downloadAll` 遇纯 HLS 视频直接给 m3u8 复制框；`hideTrends` 描述补充可用宽度说明；`isPromoted` 只匹配叶子 `span`。无头 Edge 1920×1080 真实结构（header flex-grow 居中 + nav 275 + main > 固定 990px 容器 + sidebar 350）实测：列宽 700→700px、1200→1200px（不被 990−350 或 header 留白夹死），React 重写 600/990 后自动压回 1200px 且祖先 `width=auto/max-width=none`；诊断报出 `max-width:800px` 与固定 `width:800px`；2 图原生、3 图 `cover` 透明底、`compact` gap 1px。测试 326 项断言。
- **0.2.6** —— ① **多图显示修复**：1–2 张保持 X 原生布局（2 张不再被套进九宫格），3 张及以上才重排；宫格容器去掉黑底、三种方案统一 `cover` 铺满，杜绝 `contain` + 黑底造成的四周黑边 / letterbox；结构不符合预期仍自动降级原生。② **列宽真机失效再修**：旧 `availableColWidth` 把 nav + sidebar + 56 全扣掉，真机 600–1400 很容易被夹到同一上限；现改为只保留左侧导航（右侧栏可被推挤），并在 `primaryColumn` 上写内联 `width/max-width !important`、祖先写内联 `max-width:none`，配合 MutationObserver 监听主列及祖先 `style/class`，React 重写后约 60ms 内压回；设置面板新增「列宽诊断」实时显示实际 px、窗口上限与限制来源（tag+class+computed max-width）。无头 Edge 1440×900 深层嵌套实测：列宽 700→可视 700px、1200→1117px、React 重写 600 后自动回到 1117px；2 图不宫格、3 图 `cover` 且背景透明。测试 269 项断言。
- **0.2.5** —— 修 v0.2.4 引入的**列宽滑块/缩放失效**：v0.2.4 为「返回不空白」改写的 `markWideAncestors` 会按计算样式提前 `break`、并删除“不属于当前 `querySelector` 祖先链”的 `.xui-wide-host`，加上 `resetInjected` 也会清 `.xui-wide-host`——在路由过渡（详情与时间线两个 `primaryColumn` 并存）时会把时间线祖先链的类删掉，导致主列被 X 默认宽度（约 600px）夹住、滑块看似无效。现回退为 v0.2.3 的「只加不删」写法，`resetInjected` 不再碰 `.xui-wide-host` 与缩放变量；返回不空白修复（安静期只作用于九宫格/下载按钮 + resize 重测）保留。用无头 Edge 实测：列宽滑块 700→1200 主列可视宽 500→804、字号 100→140 时 `#react-root` computed zoom 1→1.4、路由往返后仍生效。测试 256 项断言。
- **0.2.4** —— ① 流式视频直链下载（独立开关，默认开）：被动旁听页面 `fetch`/`XMLHttpRequest`，只读 X 返回的 GraphQL 响应里的 `media.video_info.variants`，取最高码率 mp4 直链用 `GM_download` 下载，解决原来 `blob:`/MSE 视频直接报「流式视频不能下载」；仅有 m3u8 时给出直链 + 复制按钮并提示用外部工具。hook 幂等、失败静默、不改原请求/返回。② 修「从推文详情返回时间线后空白」：路由往返时先清掉注入物、给 React 一段安静期渲染后再幂等重应用（九宫格/下载按钮/wide-host 类），并触发 resize 让虚拟列表重新测量；`markWideAncestors` 变得幂等并清理残留类。测试 248 项断言。
- **0.2.3** —— ① 列宽放宽到 600–1400px（默认 900），并把 `main` 的 `max-width` 收回到 100% 上限、按窗口可用宽度自动收敛，修横向溢出；② 修缩放副作用：`#react-root` 内弹窗 / 灯箱按全局倍率倒数反向缩放回 1:1，避免大图/详情评论区被裁切；③ 设置面板改为右下角可拖动、可隐藏、记住位置的胶囊按钮 + 就地浮层（顶部标签页、宽 480–560、高 80vh、独立滚动、Esc/点外收起、记住展开状态、面板字号跟随全局倍率）；④ 新增多图九宫格（1/2/3/4/5–9 布局 + 三方案 + 超 9 张 +N 展开，可单独关）。测试 209 项断言。
- **0.2.2** —— 重做设置面板（只改 UI，功能逻辑不变）：模态卡片改为左分类导航 + 右设置区 + 顶部搜索 + 固定底栏；5 分类（阅读 / 宽度与布局 / 去噪 / 媒体与下载 / 高级）、分类内子节标题、改动行 2px 竖条与悬停 ↺ 单行复原、分类显示「改 N」徽标；底栏「恢复默认（当前分类 · N 项）」带二次确认、导出 / 导入与「已自动保存 · 即时生效」提示；搜索跨分类过滤并高亮、标注「含匹配」；窄屏三级降级（1040 / 860 / 560）。字号范围 85–150%、列宽 480–760px（默认 600）。保留可拖动齿轮与位置记忆。测试 160 项断言。
- **0.2.1** —— 修复真机反馈：① 列宽真正生效（同时解除主列父级/外层容器的 `max-width` 钳制，按字号倍率对宽度补偿、窗口过窄自动收敛，解决“字号大、列窄 → 显示异常”）；② 设置按钮加大到 52px、高对比配色并加 tooltip「X 界面设置」；③ 设置按钮可拖动、记住位置（`GM_setValue`）、窗口变小时保持可见、可恢复默认，并新增脚本菜单入口（打开设置 / 恢复设置按钮位置）。字号缩放方式不变（保留整页 `zoom`）。测试 113 项断言。
- **0.2.0** —— 合并去噪（推广 / 页面杂物 / 布局精简 3 组 13 开关）与媒体下载、设置面板扩为 5 组 + 搜索过滤、自定义 CSS 兜底。

