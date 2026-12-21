# 兼容性实验场数据约定

## `pages.json`

顶层是对象，`pages` 为数组：

```json
{
  "schema_version": 1,
  "captured_at": "2026-12-21",
  "pages": [
    {
      "id": "news-comments-01",
      "url": "https://example.com/article",
      "category": "news",
      "access": "public",
      "login_required": false,
      "dynamic": "unknown",
      "intake_status": "url_checked",
      "checked_at": "2026-12-21",
      "browser_notes": "URL 可公开访问；尚未在浏览器实剪。",
      "expected": null
    }
  ]
}
```

- `id` 全局唯一，使用小写字母、数字和连字符。
- `category`：`news`、`longform_code`、`image_heavy`、`institution`、`jsonld`、`multi_candidate`。
- `access`：`public`；首批不接受需要登录或绕过验证的页面。
- `dynamic`：`yes`、`no`、`unknown`，只是候选说明，不替代浏览器验证。
- `intake_status`：`candidate`、`url_checked`、`browser_ready`、`retired`。
- `expected` 仅在 `browser_ready` 时使用；其余状态必须为 `null`。

`browser_ready` 的 `expected`：

```json
{
  "title_contains": "页面标题中稳定出现的一段",
  "must_include": ["正文必须有的一句短文本"],
  "must_exclude": ["推荐、评论、广告或导航中的一句特有文本"],
  "min_images": 0,
  "notes": "人工在浏览器中确认过的范围与限制"
}
```

短文本只用于验收定位，不保存整篇正文。

## `fixtures/*.json`

每个文件是一例：

```json
{
  "id": "news-comments-01",
  "category": "news",
  "basis": "依据一类常见文章详情结构人工合成，不复用提取器选择器。",
  "captured_at": "2026-12-21",
  "html": "<article>...</article>",
  "url": "https://fixture.invalid/news-comments-01",
  "cfg": {},
  "expect": {
    "title_contains": "测试文章",
    "must_include": ["正文中的一句"],
    "must_exclude": ["推荐阅读中的一句"],
    "min_images": 1,
    "author_equals": null,
    "date_contains": null
  }
}
```

- `id` 与文件名相同，全局唯一。
- `category` 使用与页面清单相同的六类。
- `html` 是短小、可公开的最小结构；不得包含真实个人数据、账号、Cookie 或整篇受版权保护正文。
- `basis` 必须说明该结构来自哪类公开页面，不能写“按当前实现构造”。
- `expect.must_include` 至少一条；`must_exclude` 至少一条；`min_images` 默认 0。
- `cfg` 可覆盖现有离线 harness 的配置，只用于需要确定行为的夹具。
- 断言检查必含／禁含文本、标题、作者、日期和最少图片数，不要求整篇 Markdown 逐字节相等。

## 离线报告

`run-offline.js` 的文本模式至少输出每个夹具的 `PASS`／`FAIL`、失败原因和汇总“通过 N / 失败 M”。`--json` 输出：

```json
{
  "passed": 1,
  "failed": 0,
  "cases": [
    {
      "id": "news-comments-01",
      "status": "pass",
      "errors": [],
      "via": "generic"
    }
  ]
}
```

存在失败时退出码非零；配置或输入格式错误也必须非零，不能伪装成普通失败后继续。

## 真实导出报告

`check-export.js` 读取 `pages.json` 中指定 `page-id` 的 `expected`。Markdown 直接检查；ZIP 同时读取正文与附件条目。结果区分：

- `pass`：全部已知断言满足；
- `fail`：至少一项明确违背；
- `unknown`：缺少预期、文件格式不支持或页面尚未 `browser_ready`。

至少检查标题、必含文本、禁含文本、图片引用对应的本地附件，以及 ZIP 内是否存在同名 `.assets/` 目录。报告不得把“生成了非空 Markdown”等同于通过。

本机导出件和报告不入 Git；只把脱敏后的结论和可复现的合成夹具写回仓库。
