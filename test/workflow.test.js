import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { audit, launchBrowser, optionsFor, validateReplay } from '../src/index.js';
import { renderHTML, renderBrief } from '../src/report.js';

const cli = fileURLToPath(new URL('../bin/wrapquake.js', import.meta.url));
const fixture = new URL('../docs/fixture.html', import.meta.url).href;
let folder, browser, host, server;

async function run(...args) {
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], { cwd: folder });
    return { code: 0, stdout };
  } catch ({ code, stdout, stderr }) {
    return { code, stdout, stderr };
  }
}

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wrapquake-test-'));
  browser = await launchBrowser();
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const mime = {
      '/': 'text/html',
      '/lab.css': 'text/css',
      '/probe.js': 'text/javascript',
      '/lab.js': 'text/javascript',
      '/mark.svg': 'image/svg+xml',
    };
    if (!Object.hasOwn(mime, path)) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': mime[path] + '; charset=utf-8' });
    res.end(await readFile(new URL('../docs' + (path === '/' ? '/index.html' : path), import.meta.url)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  host = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  await browser?.close();
  server?.close();
  if (folder) await rm(folder, { recursive: true, force: true });
});

test('validates input ranges, replay format and deduplicates repeated widths', () => {
  for (const input of [
    { limit: 0 },
    { widths: [Infinity] },
    { modes: [] },
    { modes: ['fake'] },
    { browser: 'no' },
    { samples: [null] },
    { shots: -1 },
  ])
    assert.throws(() => optionsFor(input));
  assert.deepEqual(optionsFor({ widths: [400, 400, 800] }).widths, [400, 800]);
  assert.throws(() => validateReplay({ schema: 'wrapquake/1', cases: [] }));
  assert.throws(() => validateReplay({ schema: 'wrapquake/1', cases: [{ target: 'x' }] }));
});

test('the demo fails on the original and passes after the CSS fix at the same widths', async () => {
  const config = { widths: [360, 768], shots: 0, settle: 0 };
  const { report } = await audit(fixture, config);
  assert.ok(report.cases.length > 5);
  assert.ok(report.cases.some((c) => c.change?.mode === 'type'));
  assert.ok(report.cases.some((c) => c.change?.mode === 'cjk'));
  assert.ok(report.cases.every((c) => c.status === 'failed'));
  const original = await audit(fixture, { ...config, report });
  assert.ok(original.report.cases.every((c) => c.status === 'failed'));
  const fixed = await audit(fixture + '?fixed', { ...config, report });
  assert.equal(fixed.report.cases.length, report.cases.length);
  assert.ok(fixed.report.cases.every((c) => c.status === 'passed'));
  assert.deepEqual((await audit(fixture + '?fixed', config)).report.cases, []);
});

test('CLI emits a portable offline report, JSON and an agent brief, with stable exit codes', async () => {
  const failing = await run(
    '--demo',
    '--fail',
    '--json',
    '--widths',
    '360',
    '--scope',
    '#download',
    '--sample',
    'Complete registration',
    '--shots',
    '1',
    '--settle',
    '0',
  );
  assert.equal(failing.code, 1, failing.stderr);
  const data = JSON.parse(failing.stdout);
  const dir = join(folder, '.wrapquake');
  const cases = join(dir, 'cases.json');
  assert.deepEqual(JSON.parse(await readFile(cases, 'utf8')), data);
  assert.equal(await readFile(join(dir, 'agent.md'), 'utf8'), renderBrief(data));
  assert.ok(!failing.stdout.includes('Save pass'));
  const page = await browser.newPage();
  await page.goto(pathToFileURL(join(dir, 'report.html')).href);
  assert.equal(await page.locator('details').count(), data.cases.length);
  assert.equal(await page.locator('img').count(), 2);
  assert.ok(
    await page
      .locator('img')
      .first()
      .evaluate((img) => img.naturalWidth > 0),
  );
  await page.selectOption('#mode', 'sample');
  assert.equal(await page.locator('details:visible').count(), 1);
  assert.equal(await page.locator('#count').textContent(), '1 case');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link').click()]);
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), data);
  await page.close();
  const result = await run(fixture + '?fixed', '--replay', cases, '--json', '--shots', '0');
  assert.equal(result.code, 0, result.stderr);
  assert.ok(JSON.parse(result.stdout).cases.every((c) => c.status === 'passed'));
  assert.deepEqual(JSON.parse(await readFile(cases, 'utf8')), data);
  assert.equal((await run('--demo', '--widths', '-2')).code, 2);
  assert.equal((await run('--nonexistent')).code, 2);
  assert.equal((await run('--demo', '--replay', cases, '--widths', '600')).code, 2);
  assert.equal((await run('--help')).code, 0);
});

test('CLI fails replay and flags changed text in every artifact', async () => {
  const html = join(folder, 'payment.html');
  const out = join(folder, 'identity');
  const out2 = join(folder, 'identity-replay');
  await writeFile(
    html,
    '<div id="pay" style="font:16px monospace;width:5ch;overflow:hidden;white-space:nowrap">PAY</div>',
  );
  const first = await run(html, '--widths', '360', '--modes', 'token', '--out', out, '--shots', '0');
  assert.equal(first.code, 0, first.stderr);
  await writeFile(html, '<div id="pay">A</div>');
  const replay = await run(html, '--replay', join(out, 'cases.json'), '--out', out2, '--shots', '0');
  assert.equal(replay.code, 1, replay.stderr);
  assert.match(replay.stdout, /1 changed/);
  assert.match(await readFile(join(out2, 'agent.md'), 'utf8'), /text changed/i);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(join(out2, 'report.html')).href);
  assert.match(await page.locator('summary').innerText(), /text changed/i);
  await page.close();
});

test('strict CI blocks a green result when targets were skipped or missing at one width', async () => {
  const html = join(folder, 'responsive.html');
  await writeFile(
    html,
    '<style>@media(max-width:400px) {main{display:none}}</style><main><p>A</p><p>B</p></main>',
  );
  const args = [
    html,
    '--widths',
    '360,768',
    '--scope',
    'main',
    '--shots',
    '0',
    '--settle',
    '0',
    '--modes',
    'token',
    '--max-extra',
    '1',
    '--out',
    join(folder, 'strict'),
  ];
  const normal = await run(...args, '--fail');
  assert.equal(normal.code, 0, normal.stderr);
  const strict = await run(...args, '--strict', '--limit', '1', '--json');
  assert.equal(strict.code, 1, strict.stderr);
  const data = JSON.parse(strict.stdout);
  assert.equal(data.viewports[0].labels, 0);
  assert.equal(data.viewports[1].truncated, true);
  const brief = await readFile(join(folder, 'strict', 'agent.md'), 'utf8');
  assert.match(brief, /360px/);
  assert.match(brief, /768px/);
  assert.equal(
    (await run(html, '--strict', '--widths', '768', '--settle', '0', '--out', join(folder, 'strict')))
      .code,
    0,
  );
});

test('replaying a legacy file remains compatible but strict CI requires verified text', async () => {
  const file = join(folder, 'legacy.json');
  await writeFile(
    file,
    JSON.stringify({
      schema: 'wrapquake/1',
      cases: [
        {
          width: 360,
          height: 850,
          target: { selector: '#download', index: 0 },
          change: { mode: 'token', step: 4, value: 'Nort' },
        },
      ],
    }),
  );
  const args = [
    fixture + '?fixed',
    '--replay',
    file,
    '--settle',
    '0',
    '--out',
    join(folder, 'legacy-report'),
  ];
  const normal = await run(...args);
  assert.equal(normal.code, 0);
  assert.equal((await run(...args, '--strict')).code, 1);
  assert.match(
    await readFile(join(folder, 'legacy-report', 'agent.md'), 'utf8'),
    /unverified|fingerprint/i,
  );
});

test('report filters the brief and exports only selected replay cases while retaining the full download', async () => {
  const { report } = await audit(fixture, {
    widths: [360, 768],
    shots: 0,
    settle: 0,
    modes: ['token', 'cjk'],
  });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.setContent(renderHTML(report));
  await page.selectOption('#width', '360');
  await page.selectOption('#mode', 'token');
  const count = await page.locator('details:visible').count();
  assert.ok(count > 0 && count < report.cases.length);
  const partialBrief = await page.locator('#brief').inputValue();
  assert.ok(partialBrief.includes('360×850'));
  assert.ok(!partialBrief.includes('768×850'));
  const search = page.getByRole('searchbox');
  await search.fill('TRAVELER');
  assert.equal(await page.locator('details:visible').count(), 1);
  assert.equal(await page.locator('details[open]:visible').count(), 1);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Save filtered/ }).click(),
  ]);
  const selected = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(selected.cases.length, 1);
  assert.equal(selected.cases[0].target.selector, '#traveler');
  assert.equal(selected.cases[0].change.mode, 'token');
  assert.equal(selected.cases[0].width, 360);
  const fixed = await audit(fixture + '?fixed', { report: selected, shots: 0, settle: 0 });
  assert.equal(fixed.report.cases[0].status, 'passed');
  await search.fill('not-a-target');
  assert.ok(await page.locator('#copy').isDisabled());
  assert.ok(await page.getByText(/No matching cases/).isVisible());
  await page.getByRole('button', { name: 'Reset filters' }).click();
  assert.equal(await page.locator('details:visible').count(), report.cases.length);
  assert.equal(await page.locator('#brief').inputValue(), renderBrief(report));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.close();
});

test('report filters leave space for native arrows and the full caption on narrow screens', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  const { report } = await audit(fixture, { widths: [360], shots: 0, settle: 0, modes: ['token'] });
  await page.setContent(renderHTML(report));
  assert.equal(await page.getByRole('combobox').count(), 3);
  const clipped = await page.locator('select').evaluateAll((selects) => {
    const canvas = document.createElement('canvas').getContext('2d');
    return selects
      .filter((el) => {
        const style = getComputedStyle(el);
        canvas.font = style.font;
        const width = canvas.measureText(el.selectedOptions[0].textContent).width;
        return (
          el.clientWidth < width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 16
        );
      })
      .map((el) => el.id);
  });
  assert.deepEqual(clipped, []);
  await page.close();
});

test('raw strings from a page cannot become active HTML in the report', async () => {
  const value = '</textarea><script>window.injected=1</script><img src=x onerror=alert(1)>';
  const { report } = await audit(fixture, {
    widths: [360],
    shots: 0,
    settle: 0,
    scope: '#download',
    modes: [],
    samples: [value],
  });
  assert.equal(report.cases.length, 1);
  report.cases[0].target.selector = value;
  const page = await browser.newPage();
  await page.setContent(renderHTML(report));
  assert.equal(await page.evaluate(() => window.injected), undefined);
  assert.equal(await page.locator('img').count(), 0);
  assert.equal(await page.locator('code').textContent(), value);
  await page.close();
});

test('protects unrelated output files and rejects malformed replay data', async () => {
  const privateFile = join(folder, 'agent.md');
  await writeFile(privateFile, 'Existing notes');
  const result = await run('--demo', '--out', folder);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Unrecognized file/);
  assert.equal(await readFile(privateFile, 'utf8'), 'Existing notes');
  await assert.rejects(audit(fixture, { report: null }), /valid case/);
});

test('missing routes never produce a passing scan', async () => {
  await assert.rejects(audit(host + '/404', { widths: [360] }), /HTTP 404/);
  await assert.rejects(audit('data:text/html,hello'), /HTTP/);
});

test('a directory alias cannot overwrite the input cases during replay', async () => {
  const out = await mkdtemp(join(folder, 'source-'));
  const alias = join(folder, 'alias');
  await symlink(out, alias, 'junction');
  const file = join(out, 'cases.json');
  const data = JSON.stringify(
    {
      schema: 'wrapquake/1',
      cases: [{ width: 360, height: 850, target: { selector: '#download', index: 0 }, change: null }],
    },
    null,
    2,
  );
  await writeFile(file, data);
  const result = await run('--demo', '--replay', file, '--out', alias, '--shots', '0');
  assert.equal(result.code, 2, result.stderr);
  assert.equal(await readFile(file, 'utf8'), data);
});

test('CLI accepts UTF-8 replay files saved with a Windows byte order mark', async () => {
  const file = join(folder, 'bom.json');
  const data = JSON.stringify({
    schema: 'wrapquake/1',
    cases: [{ width: 360, height: 850, target: { selector: '#download', index: 0 }, change: null }],
  });
  await writeFile(file, '\ufeff' + data);
  const result = await run('--demo', '--replay', file, '--out', join(folder, 'bom'), '--json');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).cases[0].status, 'passed');
});

test('the playground can step between the last fit and first break and compare the same step after fixing', async () => {
  const page = await browser.newPage();
  await page.goto(host);
  await page.locator('#status.bad').waitFor({ timeout: 3000 });
  const fit = page.getByRole('button', { name: /Last fit/ });
  const broken = page.getByRole('button', { name: /First break/ });
  assert.ok(await fit.isVisible());
  await fit.click();
  const index = Number(await page.locator('#level').inputValue());
  assert.equal(await page.locator('#status').textContent(), 'Fits');
  await broken.click();
  assert.equal(Number(await page.locator('#level').inputValue()), index + 1);
  assert.equal(await page.locator('#status').textContent(), 'Clipped');
  const text = await page.locator('#passenger').innerText();
  await page.click('#fix');
  assert.equal(await page.locator('#passenger').innerText(), text);
  assert.equal(await page.locator('#status').textContent(), 'Fits');
  await page.click('#fix');
  await page.click('#lang');
  assert.ok(await page.getByRole('button', { name: /首次裁切/ }).isVisible());
  await page.fill('#name', 'W'.repeat(32));
  assert.ok(await page.getByRole('button', { name: /刚好容纳/ }).isDisabled());
  await page.getByRole('button', { name: /首次裁切/ }).click();
  assert.equal(await page.locator('#level').inputValue(), '0');
  await page.close();
});

test('the public playground responds to dragging, corrections and language changes', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(host);
  await page.locator('#status.bad').waitFor({ timeout: 3000 });
  await page.locator('#level').press('Home');
  assert.equal(await page.locator('#passenger').innerText(), 'Alex Morgan');
  assert.equal(await page.locator('#status').textContent(), 'Fits');
  await page.fill('#name', 'Alexandra Morgan');
  for (const mode of ['type', 'words', 'token', 'cjk']) {
    await page.click('[data-mode="' + mode + '"]');
    await page.locator('#level').press('End');
    assert.equal(await page.locator('#status').textContent(), 'Clipped', mode);
    await page.click('#fix');
    assert.equal(await page.locator('#status').textContent(), 'Fits');
    await page.click('#fix');
  }
  await page.click('#lang');
  assert.equal(await page.locator('#status').textContent(), '已裁切');
  await page.fill('#name', '<b>Anna</b>');
  assert.equal(await page.locator('#passenger b').count(), 0);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  await page.close();
});
