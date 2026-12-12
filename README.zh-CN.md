<div align="center">

# Wrapquake

**再加几个字，你的界面就装不下了？**

[中文互动演示](https://zwenpeng.github.io/wrapquake/?lang=zh) · [查看实测报告](https://zwenpeng.github.io/wrapquake/report.html) · [Agent 技能](skills/wrapquake/SKILL.md) · [English](README.md)

[![CI](https://github.com/Zwenpeng/wrapquake/actions/workflows/ci.yml/badge.svg)](https://github.com/Zwenpeng/wrapquake/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-294dff)](LICENSE)

[![拖动滑块复现登机牌姓名被裁切，应用 CSS 修复后再次检查](docs/demo.gif)](https://zwenpeng.github.io/wrapquake/?lang=zh)

</div>

AI 做好的结账页，“付款”两个字刚好放得下。换成“确认并提交订单”，按钮可能只剩半行文字。

Wrapquake 在真实浏览器里一次只改一段文字，逐字测试，记下**第一次出问题的输入**。把复现条件交给 Codex、Claude Code 或同事，修复后再用原来的失败样例验收。

## 快速体验

需要 Node.js 20 以上版本、Git 和 Chrome 或 Edge。先在空目录运行内置示例。

```sh
npx -y github:Zwenpeng/wrapquake#v1.1.0 --demo
```

打开终端打印的 `report.html` 链接。示例登机牌故意保留了几处布局问题。想检查自己的页面，启动本地开发服务器后运行

```sh
npx -y github:Zwenpeng/wrapquake#v1.1.0 http://localhost:3000 --widths 360,768,1280
```

也可以传入本地 HTML 文件。如果没有浏览器，执行 `npx playwright-core@1.66.0 install --only-shell chromium` 下载匹配版本。检查在本机进行，无需模型或 API Key。被测网页仍然会发出自己的网络请求。

## 怎么把问题交给 Agent

先安装到你的项目，针对一个按钮检查真实翻译。

```sh
npm install -D github:Zwenpeng/wrapquake#v1.1.0
npx wrapquake http://localhost:3000/checkout --scope "#pay" --modes none --sample "确认并提交订单" --sample "Zahlung abschließen" --out .wrapquake/before
```

| 输出文件 | 用途 |
| --- | --- |
| `report.html` | 在一个离线页面中对照原始与变更后的截图，按屏幕宽度或测试类型筛选 |
| `agent.md` | 交给编程智能体，包含选择器、窗口大小、修改方式和测量结果 |
| `cases.json` | 留下失败用例，修复后在同一页面重跑 |

```sh
npx wrapquake http://localhost:3000/checkout --replay .wrapquake/before/cases.json
```

在报告里可以搜索选择器，按窗口、测试类型和状态筛选。点击 **Copy filtered brief** 只复制当前筛选出的待处理问题。**Save filtered cases** 将可见用例导出为可重跑的 JSON。**Download all** 始终保留完整结果。

重跑时会核对选择器、文本节点位置和去掉首尾空白后原文的 SHA-256 摘要。原文已经变化时标记为 `changed`，跳过修改。元素不存在或不可见时标记为 `missing`。两者都返回失败。如果文案本来就要更改，检查新页面后重新扫描。旧版 v1.0.0 用例仍可重跑，但会提示无法验证原文。两个内容相同的标签互换位置仍可能无法识别。

修复后建议再做一次完整扫描，确认没有引入新问题。

[实测报告](https://zwenpeng.github.io/wrapquake/report.html)里，360 像素宽的登机牌原本能显示 Alex Morgan。依次追加测试串的前 8 个字母仍正常，加到第 9 个字母时，`Northwind` 让姓名被裁掉了 12 像素。换成中文测试串，第 5 个汉字就触发了裁切。阈值会随字体、窗口和文案而变化。[集成测试](test/workflow.test.js)会在修复前后分别重跑这些样例。

### 安装可选技能

可以用 [skills CLI](https://github.com/vercel-labs/skills) 安装，也可以将 [skills/wrapquake](skills/wrapquake/) 整个目录复制到项目的 `.agents/skills/` 或 `.claude/skills/` 下。

```sh
npx skills add Zwenpeng/wrapquake --skill wrapquake
```

可以直接这样要求编程智能体工作。

> 用 Wrapquake 检查 http://localhost:3000 的结账页。测试 360 和 768 像素宽度下的中德文按钮。保留完整文案，修复非预期裁切，重跑失败样例，再完整扫描一遍，告诉我改了什么。

## 检查方式

| 模式 | 做了什么 |
| --- | --- |
| `token` | 逐字追加连续字母，模拟长编号和用户名 |
| `words` | 逐字追加含空格的短语，检查换行和固定高度 |
| `cjk` | 逐字追加汉字，检查字宽与断行差异 |
| `type` | 把当前元素的计算字号分别放大 25%、50%、75% 和 100% |
| `--sample` | 用指定文案替换原文，可以多次传入 |

每次只改变一个文本节点，字号模式作用于其父元素。工具测量浏览器中文字的矩形范围、裁切边界、视口和附近文字，同时检查整个页面是否变宽。容差为 2 个 CSS 像素。原始页面已存在的问题单独记录。同一处 CSS 缺陷可能对应多个失败用例。

## 常用参数

| 参数 | 作用 |
| --- | --- |
| `--widths 360,768,1280` 和 `--height 850` | 每个视口分别加载页面 |
| `--scope "main"` 和 `--ignore ".ticker"` | 指定检测范围和跳过区域，也可使用 `data-wrapquake-ignore` |
| `--limit 50` 和 `--max-extra 24` | 每个视口最多检查 50 段文字，每组最多追加 24 个字符 |
| `--modes token,words,cjk,type` | 选取部分模式。只测真实文案时用 `--modes none --sample "..."` |
| `--wait-for "#ready"` 和 `--settle 250` | 等待指定元素可见，额外等待 250 毫秒 |
| `--shots 8` | 默认最多保留 8 组截图。传 `0` 可关闭 |
| `--out .wrapquake` | 替换输出目录中同名的三个文件。重跑默认输出到 `.wrapquake/replay` |
| `--json` 和 `--fail` | 在标准输出打印 JSON，有问题时让 CI 失败 |
| `--strict` | 包含 `--fail`。达到检测上限、部分视口没有目标、截图未成功或旧版原文无法核验时也返回失败 |

在 CI 中可用 `npx wrapquake ./dist/index.html --scope "main" --strict --shots 0`。默认扫描用于查看结果。启用 `--fail` 后，发现问题返回 1。重跑有未解决用例或严格模式下有覆盖警告也会返回 1。运行错误（包括所有视口都没有可测文字）返回 2。用 `--help` 查看完整参数。[英文说明](README.md#already-using-playwright)包含在已有 Playwright 流程里检查登录态页面的示例。

## 适用范围和隐私

- 检查主文档中长度不超过 240 个 UTF-16 代码单元的可见文本。跳过隐藏区域、可编辑内容、SVG、画布、iframe 和 Shadow DOM。检查报告里的 `truncated` 字段，确认是否达到数量上限。
- 对有意使用省略号、行数限制或滚动的区域做了过滤。邻近文字为抽样检测。复杂变换、遮罩、动态渲染和虚拟列表可能造成误报或漏报。字号测试与浏览器整体缩放有差别。
- 请选择有权测试的页面和模拟数据。工具会恢复文字及内联样式，页面自己的监听器仍可能响应变化。截图、选择器、忽略规则和自定义文案可能涉及隐私。短文案也可能通过摘要被猜出，分享前请检查。建议将 `.wrapquake/` 加到项目的 `.gitignore`。

[参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [MIT 许可证](LICENSE)
