# Universal Clipper 兼容性实验场

本目录用两类证据检查 Universal Clipper：

1. **离线夹具回归**：用来源清楚的最小 HTML 页面重放提取器，验证正文范围、元数据、图片引用和噪音排除。
2. **真实浏览器导出验收**：对公开网页做实剪，保存导出文件到仓外或本目录忽略位置，再按页面清单检查正文、禁抓内容和图片附件。

离线夹具不冒充真实网站。服务器抓回的 HTML 也不等于用户浏览器最终看到的 DOM；动态加载、登录态、真实图片下载和浏览器落盘只能由实剪证据判断。

## 目录与边界

- `pages.json`：公开网页候选与实剪预期；只存 URL、访问条件、核查状态和必要短句，不存 Cookie、账号、完整页面或真实剪藏正文。
- `fixtures/*.json`：最小、合成或脱敏的结构夹具；必须有独立网页结构依据，不能按当前选择器反向拼题。
- `run-offline.js`：复用 `../tests/test-harness.js` 执行离线夹具并报告通过／失败。
- `check-export.js`：检查真实浏览器导出的 Markdown 或 ZIP，不联网。
- `tests/`：验证实验场自身能发现缺正文、漏图片、混入噪音和损坏压缩包。
- `reports/`、`exports/`：仅本机证据，不入 Git。

第一阶段先建立基线和真实失败清单，不为了让测试全绿而修改提取器。确认失败属于产品缺陷后，再单独修复并补回归夹具。

## 首批页面类别

`pages.json` 至少覆盖六类各四个公开页面：

- `news`：普通新闻，推荐或评论较多；
- `longform_code`：长文，含代码、公式或表格；
- `image_heavy`：图片较多，涉及懒加载或图注；
- `institution`：机构、政府或公司说明页；
- `jsonld`：正文可从 JSON-LD 定位；
- `multi_candidate`：多个正文候选，列表、论坛或同页多篇结构。

`intake_status=url_checked` 只表示 URL 在采集日可访问，不允许据此宣称真实剪藏通过。只有完成浏览器实剪并写清预期后，页面才能改成 `browser_ready`。

## 使用

离线夹具：

```powershell
node universal-clipper/compatibility/run-offline.js
node universal-clipper/compatibility/run-offline.js --json
```

检查一份真实导出：

```powershell
node universal-clipper/compatibility/check-export.js <page-id> <导出.md 或 .zip>
```

实验场自身测试：

```powershell
node universal-clipper/compatibility/tests/test-compatibility.js
```

运行前只需仓库现有 `jsdom` 测试依赖，不增加浏览器驱动、网络抓取或运行时依赖。真实页面证据的使用和清理按[仓库任务规则](../../AGENTS.md)执行。
