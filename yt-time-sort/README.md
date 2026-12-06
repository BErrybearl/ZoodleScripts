# YouTube 按上传时间排序（含频道内搜索）

在 YouTube 与 m.youtube 的搜索结果、频道内搜索里按上传日期（新→旧）排序。优先用 YouTube 原生的「上传日期」排序重新加载；原生参数被其它筛选挤掉时，用「重排已加载」把当前页已加载的结果直接排好。当前版本 **2.1.0**。

## 一键安装

安装 Tampermonkey 或 Violentmonkey 后，打开下面的地址，确认安装即可：

<https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/yt-time-sort/yt-time-sort.user.js>

脚本只有一个文件，`@run-at document-start`、`@grant none`、`@noframes`，不加载外部资源，不联网，不采集数据。已经装过旧版的，替换原脚本，避免重复安装。

## 功能

- **自动排序**：进入搜索结果页（`/results?search_query=…`）或频道内搜索（`/@频道/search?query=…`）后，把 `sp` 里的排序字段改成「上传日期」并跳转。已经是上传日期排序的页面不再跳转；同一目标的重试有次数与冷却上限，不会反复刷新。
- **重排已加载**：不改地址、不重新加载，只把当前 DOM 里已经出现的视频卡片按时间从新到旧填回原来的位置。
- **强制**：页面已经带着其它筛选（时长、类型等）时，默认不覆盖，因为按上传日期排序会丢掉那些筛选；打开「强制」后只覆盖排序字段，筛选本身保留。
- **诊断**：把页面类型、查询词、`sp`、是否已是上传日期排序、卡片数、有时间文案的卡片数、容器数和几条样本打到控制台，方便判断为什么没排上。

## 面板

面板只在搜索页右下角出现，离开搜索页自动移除。

| 控件 | 作用 |
|---|---|
| 按时间排 | 用原生「上传日期排序」重新加载本页；已经是该排序或已有其它筛选时给出提示 |
| 重排已加载 | 只重排当前已加载的卡片，提示实际重排条数与有时间文案的条数 |
| 诊断 | 输出诊断摘要到控制台，并在状态栏显示卡片数 |
| 自动 | 进入搜索页自动按时间排；关闭后只保留手动入口 |
| 强制 | 已有其它筛选时也覆盖排序字段；筛选条件本身不动 |
| × | 收起面板。同一地址不再自动重建，换到别的搜索页会重新出现 |

两个开关写入 `localStorage`，刷新后沿用；存储不可用（隐私模式等）时退化为当前页有效，功能不受影响。

## 时间文案识别

同一条正则加单位字典解析，单位统一换算成秒：

- 简体、繁体中文：`3天前`、`2 小時前`、`1 個月前`、`剛剛`、`昨天`
- 英文：`3 days ago`、`streamed 3 days ago`、`premiered 5 hours ago`、`just now`、`yesterday`
- 日文、韩文：`2 時間前`、`3日前`、`3일 전`、`2시간 전`
- 德文、法文、西班牙文：`vor 3 Tagen`、`il y a 3 jours`、`hace 3 días`
- 全角数字与全角字母（NFKC 归一）、NBSP 等特殊空格
- 播放量与时间混排：`10K views · 2 hours ago`、`2 hours ago · 10K views`

直播、首播、待播（`LIVE`、`直播`、`首播`、`Scheduled`、`Upcoming` 等）标记为直播（内部值 `-1`）；完全识别不出的文案不参与比较，排序时排在最后。

## 技术亮点

**`sp` 是 protobuf，只改排序字段。** `sp` 里的 field 1 是排序（`2` = 上传日期），field 2 及之后是用户筛选。脚本自己解析字段边界，只把 field 1 重写成 `2`，其余字段逐字节透传，所以时长、类型等筛选不会丢。同时处理几种真实输入：多字节 field tag（如 field 17 的 `88 01`）、query 里 `+` 被读成空格、双层 URL 编码。畸形输入直接拒绝：非法 base64 字符、长度为 `4n+1` 的截断串、以及负长度 varint（`12 80 80 80 80 08`）都返回 `null`，不会跳字错位解码，也不会陷入死循环。

**DOM 只做最小搬移。** 一次逗号选择器收集全部卡片，按父容器分组。每组先判断是否已经有序，同序直接返回 0 变更；需要调整时只把视频节点填回它们原本占的槽位，广告、货架、推荐位等非视频节点保持原有索引不动。`ytd-rich-item-renderer > ytd-video-renderer` 这类嵌套卡片只算一次；`#secondary`（右侧推荐）和移动端 `ytm-single-column-watch-next-results-renderer` 容器排除在外。

**导航不用轮询。** `history.pushState`/`replaceState` 钩子、`popstate`、`yt-navigate-finish`、`yt-page-data-updated` 和 Navigation API 统一触发，350 毫秒防抖后检查面板与自动跳转。`document-start` 注入，body 出现前用 MutationObserver 等一次，不阻塞页面。

**调试接口**：`window.__ytTimeSort` 暴露 `version`、`sortLoaded`、`diagnose`、`goSorted`、`isChannelSearchPage`，以及 `core`（`parseAge`、`orderAges`、`isUploadSort`、`mergeSp`、`parseSp`、`buildSortedUrl`、`collect`、`reorder`、`sortAll`），控制台里可以直接调用。

## 已知限制

- 依赖 YouTube 当前的内部结构（`ytd-*`、`ytm-*` 选择器和元数据文案），不是官方接口，改版后可能需要更新选择器。
- 只处理已经出现在页面上的卡片；无限滚动新加载的卡片需要再点一次「重排已加载」，或直接刷新让原生排序生效。
- 时间解析是规则匹配，只覆盖上面列出的写法。新写法、未覆盖的语言会解析成「无时间」并排在最后，不会猜。
- 按相对时间排序，不换算时区，也不处理「1 个月前」这类粗略单位带来的同值并列顺序。
- 「强制」只覆盖排序字段，不改变筛选条件；筛选过多时 YouTube 侧仍可能丢掉部分结果。
- 频道内搜索、全局搜索页之外的位置（首页、观看页、播放列表）不排序，也不显示面板。
- 不绕过登录或人机验证；页面语言由 YouTube 自身决定，脚本不注入翻译。

## 开发与验证

脚本仍为单文件零运行时依赖。测试只用仓库共享的离线环境，不联网：

    npm run setup
    npm test

| 测试文件 | 检查范围 |
|---|---|
| tests/test-yt-time-sort.js | 装载与 `document-start`、storage 降级、`parseAge`（中繁英日韩德法西、全角、直播、无效文案）、`sp` 的 `isUploadSort`/`parseSp`/`mergeSp` 与畸形输入、`collect`/`reorder`/`sortAll` 的嵌套去重与槽位保持、`#secondary` 与移动端容器排除、面板挂载与收起、性能微基准 |

测试套件共 193 项断言，任一失败即以退出码 1 结束，并打印 `[PERF]` 实测耗时（1000 次 `parseAge`、150 张视频卡混 50 个广告节点的 `sortAll`）。负长度 varint 这类会拖死进程的输入放在带超时的子进程里跑，避免整套测试被拖垮。用例通过 `YT_TIME_SORT_SCRIPT=<path>` 可指向本地对照实现自检，默认加载 `yt-time-sort/yt-time-sort.user.js`。

离线用例验证的是解析、重排和面板逻辑，不代替真实页面的试用：YouTube 改版、真实登录态下的筛选组合，仍需在浏览器里点一次「诊断」核对。
