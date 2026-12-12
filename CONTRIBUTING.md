# Contributing

A small HTML page that demonstrates a missed layout or a false alarm is especially useful. Please replace production content with synthetic labels. Include the affected width, font, browser and flags. [Open a layout issue](https://github.com/Zwenpeng/wrapquake/issues/new?template=layout.yml).

## Development

Use Node.js 20 or newer and npm. From a clone, run

```sh
npm ci
npx playwright-core install --only-shell chromium
npm run check
npm test
npm run demo
```

You can skip the browser install if you have Chrome or Edge. For the playground, serve `docs/` as static files, for example with `python -m http.server 8000 --bind 127.0.0.1 --directory docs`.

- `docs/probe.js` runs inside the browser, both from the CLI and the playground. Keep `probe` self-contained so Playwright can serialize it. Restore text and style in every path.
- `src/index.js` handles browser lifecycle, validation, screenshots and replay. `bin/wrapquake.js` owns command-line behavior. `src/report.js` generates local artifacts.
- `test/probe.test.js` uses small browser fixtures. `test/workflow.test.js` covers the command, reports and interactive demo.
- For a new detector, show one failing example and a nearby passing counterexample. Test that a correct change passes the same replay. Do not weaken assertions just to accommodate a new font. Use relative sizes such as `ch` where possible.

To regenerate the sample report use `node bin/wrapquake.js --demo --widths 360,768 --shots 30 --out output/report` and copy only `output/report/report.html` to `docs/report.html`. Inspect it in a browser first. Keep personal data out of screenshots and commits.

By contributing you agree to license your changes under the project's MIT license.
