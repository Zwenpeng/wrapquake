import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
