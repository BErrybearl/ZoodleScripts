# 用户脚本合集 · zoodle-scripts

公开的浏览器用户脚本合集：每个脚本都是单文件、零运行时依赖，装上即用，适配 Tampermonkey / Violentmonkey。

## 脚本总表

| 脚本 | 版本 | 作用 | 匹配站点 | 说明 |
|---|---|---|---|---|
| [万能剪藏 Universal Clipper](universal-clipper/) | 1.5.1 | 把网页正文存成本地 Markdown，含元数据与图片本地化 | 几乎全站（排除本机页面与部分搜索页） | [README](universal-clipper/README.md) · [STATUS](universal-clipper/STATUS.md) |
| [YouTube 按上传时间排序](yt-time-sort/yt-time-sort.user.js) | 2.1.0 | 搜索结果与频道内搜索按上传日期（新→旧）排序，自带「重排已加载」兜底 | `www.youtube.com` / `m.youtube.com` | 见脚本头部注释与面板按钮 |
| [X 界面优化 X UI Enhancer](x-ui-enhancer/) | 0.7.3 | 放大字号、加宽时间线、三大去噪、多图（3 张以上）九宫格与媒体一键下载（点击时按需解析视频直链，零常驻监听），双架构自适应（旧版 React Native Web + 新版 Tailwind/Base UI/XDS `data-app-frame`），胶囊 + 就地浮层设置 | `x.com` / `twitter.com` | [README](x-ui-enhancer/README.md) · [STATUS](x-ui-enhancer/STATUS.md) |

## 一键安装

先在浏览器安装 Tampermonkey 或 Violentmonkey，再点下面的 Raw 链接，在脚本管理器的安装页确认保存即可。

| 脚本 | 一键安装（Raw 直链） |
|---|---|
| 万能剪藏 Universal Clipper | <https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/universal-clipper/universal-clipper.user.js> |
| YouTube 按上传时间排序 | <https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/yt-time-sort/yt-time-sort.user.js> |
| X 界面优化 X UI Enhancer | <https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/x-ui-enhancer/x-ui-enhancer.user.js> |

直链形态固定为 `<脚本目录>/<脚本目录>.user.js`：

    https://raw.githubusercontent.com/BErrybearl/zoodle-scripts/main/<dir>/<dir>.user.js

用 `raw.githubusercontent.com` 的地址，不要用 `github.com/.../blob/...` 的网页地址——后者返回 HTML 页面，脚本管理器无法识别。分支固定 `main`，不指向某个 commit 或 tag，这样发版后更新才能生效。

## 自动更新

两个脚本已在元数据里声明 `@updateURL` 与 `@downloadURL`，两者指向同一个 Raw 直链。脚本管理器会按自己的周期（Tampermonkey 默认约每天一次）读取该地址的元数据，比对 `@version`；只有版本号变大才会下载新版本。

```mermaid
flowchart LR
  A["改 @version 与脚本内版本号"] --> B["提交到 main"]
  B --> C["raw.githubusercontent.com 更新"]
  C --> D["脚本管理器周期检查 @updateURL"]
  D --> E{"版本号更大？"}
  E -- 是 --> F["按 @downloadURL 下载更新"]
  E -- 否 --> D
```

因此发版时必须同时改脚本头部 `@version` 与脚本内的版本号，并同步本文件的总表；只改一处会出现“管理器认为已最新、面板仍显示旧版本”的分裂。

## 目录结构

    userscripts/
      README.md                    # 本文件：总表、安装、更新约定
      LICENSE                      # MITNC-1.0
      AGENTS.md                    # 协作与开发规则
      package.json                 # 共享离线测试入口（jsdom 固定版本）
      scripts/
        check.ps1                  # 提交前检查门槛
        test.js                    # 汇总测试运行器
      .githooks/pre-commit         # 可选：提交前自动跑 check.ps1
      universal-clipper/           # 脚本目录，目录名与脚本名一致
        universal-clipper.user.js  # 单文件用户脚本（唯一运行产物）
        README.md                  # 用法与限制
        STATUS.md                  # 当前状态与验证记录
        tests/                     # 离线测试，不随脚本分发
      yt-time-sort/
        yt-time-sort.user.js
        tests/

## 离线开发与测试

Node.js 版本要求：`^22.22.2 || ^24.15.0 || >=26.0.0`。测试依赖固定为 `jsdom 30.1.2`，按 `package-lock.json` 复现，全程离线。

    npm run setup    # 等同于 npm ci --ignore-scripts
    npm test         # 汇总运行所有离线测试，并静态校验脚本元数据

提交前运行仓库检查，任一项不通过则退出码非 0：

    pwsh -NoProfile -File scripts/check.ps1

想让它自动执行，可启用仓库内钩子：`git config core.hooksPath .githooks`。

`npm test` 依次运行每个测试文件，某个文件失败不会中断其余文件，最后输出汇总表；同时检查每个 `*.user.js` 的 `@version` 是否与脚本内版本号一致、`@updateURL` 与 `@downloadURL` 是否相同。

## 许可与隐私

以 [MITNC-1.0](LICENSE)（MIT + NO CLAUDE License，源码可用）许可发布。

- 仓库只包含脚本、测试与文档，不含个人路径、账号、token、真实配置或剪藏内容。
- 脚本不调用 AI 服务，不上传剪藏结果；运行态数据只存在于浏览器存储和用户自己导出的文件里。
- 本仓库不提供绕过人机验证的能力。
