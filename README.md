<div align="center">

# Wrapquake

**How many extra characters break your UI?**

[Live playground](https://zwenpeng.github.io/wrapquake/) · [Sample report](https://zwenpeng.github.io/wrapquake/report.html) · [Agent skill](skills/wrapquake/SKILL.md) · [简体中文](README.zh-CN.md)

[![CI](https://github.com/Zwenpeng/wrapquake/actions/workflows/ci.yml/badge.svg)](https://github.com/Zwenpeng/wrapquake/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-294dff)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-20%2B-14795b)](package.json)

[![An interactive boarding pass clips a long name. Apply a CSS fix and the same name fits.](docs/demo.gif)](https://zwenpeng.github.io/wrapquake/)

</div>

An AI coding agent builds a checkout that looks great with “Pay”. Then a customer sees “Zahlung abschließen” cut in half.

Wrapquake opens your page in Chromium, grows **one label at a time** and records the first change that clips text, collides with nearby text or widens the page. Give the failing case to Codex, Claude Code or a teammate. Replay it after the fix.

## Quick start

With Node.js 20+, Git and Chrome or Edge, try the built-in example from an empty directory.

```sh
npx -y github:Zwenpeng/wrapquake#v1.1.0 --demo
```

Open the printed `report.html` link. The example **intentionally breaks**. To check your own app, start its dev server and run

```sh
npx -y github:Zwenpeng/wrapquake#v1.1.0 http://localhost:3000 --widths 360,768,1280
```

No API key, model, browser extension or Wrapquake account. The scan runs locally. The target page can still make its own network requests.

<details>
<summary>Install in a project, run from source or use a standalone browser</summary>

```sh
npm install -D github:Zwenpeng/wrapquake#v1.1.0
npx wrapquake --help
```

Alternatively, clone the repo and use `node bin/wrapquake.js` in place of `npx wrapquake`.

```sh
git clone https://github.com/Zwenpeng/wrapquake.git
cd wrapquake
npm ci
npm run demo
```

The default browser order is Playwright Chromium, Chrome, Edge. Use `--browser chrome` or `--browser msedge` to choose. Without a browser, install the matching Chromium build with `npx playwright-core@1.66.0 install --only-shell chromium`.

</details>

## From a failure to a regression test

The commands below assume a project install. A local HTML path also works.

```sh
npx wrapquake http://localhost:3000/checkout --scope "#pay" --modes none --sample "Zahlung abschließen" --sample "确认并提交订单" --out .wrapquake/before
```

| File in the output folder | What to do with it |
| --- | --- |
| `report.html` | Inspect original and stressed screenshots side by side. Filter by screen width or probe. |
| `agent.md` | Give the failing selector, viewport, exact change and measured effect to a coding agent. |
| `cases.json` | Keep the failures. Replay them against the same page after a change. |

```sh
npx wrapquake http://localhost:3000/checkout --replay .wrapquake/before/cases.json
```

In the report, search for a selector and filter by width, probe or status. **Copy filtered brief** sends just the visible issues to your clipboard. **Save filtered cases** exports a smaller JSON file for targeted replay. **Download all** keeps the complete run.

Replay checks the selector, text node index and a SHA-256 fingerprint of the original text with surrounding whitespace trimmed. A renamed label produces `changed` before any mutation. Hidden or absent targets produce `missing`. Both fail replay. Restore the test data or review a fresh scan if the change was intentional. Cases from v1.0.0 still run with a warning because they lack fingerprints.

Run a fresh scan after replay to catch newly introduced failures. Keep fonts and input data consistent. Two identical labels can still trade places without a text mismatch.

**Example from the [sample report](https://zwenpeng.github.io/wrapquake/report.html)** · At 360 CSS pixels, `#traveler` with “Alex Morgan” fits eight extra letters of the test suffix. Appending `Northwind` clips the name by 12 px in the captured environment. Five extra Chinese characters trigger the same constraint. The [fixture](docs/fixture.html) includes a fixed state at `?fixed` and the [integration test](test/workflow.test.js) replays both versions.

## Use with a coding agent

Install the optional [skill](skills/wrapquake/SKILL.md) with the [skills CLI](https://github.com/vercel-labs/skills), or copy `skills/wrapquake/` into your project's `.agents/skills/` or `.claude/skills/`.

```sh
npx skills add Zwenpeng/wrapquake --skill wrapquake
```

Try this request in your coding agent.

> Use Wrapquake on the checkout at http://localhost:3000. Check the order button at 360 and 768 px with German and Chinese labels. Keep the full text readable. Fix unintended clipping, replay the failures, then scan again. Show me what changed.

## What gets measured

| Probe | Isolated change |
| --- | --- |
| `token` | Grow an unbroken suffix, useful for references and user handles |
| `words` | Grow a phrase with spaces to expose wrapping and fixed heights |
| `cjk` | Append Chinese characters to test different glyph widths and line breaks |
| `type` | Raise one element's computed font size by 25%, 50%, 75% and 100% |
| `--sample` | Replace the label with each exact string you provide |

Text probes advance by one generated character, stopping at the first measured failure per mode and target. This catches non-monotonic layouts that can recover at a later step. The threshold applies to **that sequence**, font and viewport. The type probe changes an element's font size independently of browser zoom.

Wrapquake compares DOM text ranges to clipping ancestors, nearby text and viewport edges. It also watches for page width growth. A 2 CSS px tolerance filters rounding noise. Existing findings are recorded separately. Multiple cases may describe one CSS problem.

### CLI and CI

| Option | Default / behavior |
| --- | --- |
| `--widths 360,768,1280` · `--height 850` | Fresh browser context per viewport |
| `--scope "main"` · `--ignore ".ticker"` | CSS selectors. Add `data-wrapquake-ignore` to opt out a subtree |
| `--limit 50` · `--max-extra 24` | First 50 eligible text nodes per width, up to 24 extra characters per text probe |
| `--modes token,words,cjk,type` | Choose a subset, or `none` with at least one `--sample` |
| `--wait-for "#ready"` · `--settle 250` | Wait for visible content, then allow settling time in ms |
| `--timeout 15000` | Limit each navigation, selector or font wait in ms |
| `--shots 8` | Up to eight screenshot pairs in the HTML. Set to `0` for text-only output |
| `--out .wrapquake` | Replaces the three named artifacts. Replay defaults to `.wrapquake/replay` |
| `--json` · `--fail` | Print JSON on stdout. Fail the scan on baseline or stress findings |
| `--strict` | Includes `--fail` and also fails on a truncated scan, an empty viewport, unavailable screenshot pairs or unverified legacy replay |

For CI use `npx wrapquake ./dist/index.html --scope "main" --strict --shots 0`. Exit **0** means the command completed under the selected policy, **1** means a gated finding, coverage warning in strict mode or unresolved replay, **2** means a setup or execution error (including no visible targets anywhere). The default scan is informational. Review `viewports[].truncated` before interpreting coverage.

### Already using Playwright?

Scan a page after your own navigation, login or interaction. `scanPage` keeps the current viewport and returns in-memory results. It does not close your page.

```js
import { scanPage } from 'wrapquake';

await page.getByRole('button', { name: 'Checkout' }).click();
const { cases, stats } = await scanPage(page, {
  scope: '[role="dialog"]',
  waitFor: '#pay',
  modes: ['words', 'type'],
  samples: ['Zahlung abschließen'],
  shots: 0,
});
console.log(stats, cases);
```

## Boundaries and privacy

- Checks visible DOM text nodes up to 240 UTF-16 code units in the main document. Skips editable controls, hidden subtrees, SVG, canvas, shadow roots and frames. A page can contain more labels than the default limit.
- Intentional ellipsis, line clamping and scrolling are treated as layout choices. Neighbor checks sample nearby siblings. Transforms, overlays, virtual lists, asynchronous re-renders and custom clipping may cause missed or spurious findings.
- Use stable test data. The CLI loads a real page, requests reduced motion and injects a rule to suppress transitions and animations. Text and inline styles are restored, but application observers can react to mutations. Use test pages you control.
- Screenshots can contain sensitive content. Selectors, ignore rules, custom samples and text fingerprints appear in saved cases even with `--shots 0`. A short label may be guessable from its fingerprint. Review files before sharing. Add `.wrapquake/` to your own `.gitignore`.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)
