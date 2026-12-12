import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { probe } from '../docs/probe.js';

export const modes = ['token', 'words', 'cjk', 'type'];
export const defaults = {
  widths: [360, 768, 1280],
  height: 850,
  limit: 50,
  maxExtra: 24,
  modes,
  samples: [],
  scope: 'body',
  settle: 250,
  shots: 8,
  timeout: 15000,
};

export function optionsFor(input = {}) {
  const o = { ...defaults, ...input };
  const between = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;
  for (const [key, min, max] of [
    ['height', 200, 4000],
    ['limit', 1, 500],
    ['maxExtra', 1, 200],
    ['settle', 0, 60000],
    ['shots', 0, 100],
    ['timeout', 100, 120000],
  ]) {
    if (!between(o[key], min, max)) throw new Error('Invalid ' + key + ' (' + min + '–' + max + ').');
  }
  if (
    !Array.isArray(o.widths) ||
    !between(o.widths.length, 1, 20) ||
    !o.widths.every((w) => between(w, 200, 4000))
  )
    throw new Error('Expected 1–20 widths of 200–4000px.');
  if (
    !Array.isArray(o.samples) ||
    o.samples.length > 30 ||
    !o.samples.every((s) => typeof s === 'string' && between(s.length, 1, 1000))
  ) {
    throw new Error('Use up to 30 non-empty sample strings of at most 1000 characters.');
  }
  if (
    !Array.isArray(o.modes) ||
    !o.modes.every((m) => modes.includes(m)) ||
    (!o.modes.length && !o.samples.length)
  )
    throw new Error('Choose token, words, cjk, type or provide a sample.');
  if (o.browser && !['auto', 'chrome', 'msedge', 'chromium'].includes(o.browser))
    throw new Error('Unknown browser.');
  return { ...o, widths: [...new Set(o.widths)], modes: [...new Set(o.modes)] };
}

export async function launchBrowser(name = 'auto') {
  const errors = [];
  for (const channel of name === 'auto' ? ['chromium', 'chrome', 'msedge'] : [name]) {
    try {
      return await chromium.launch(channel === 'chromium' ? {} : { channel });
    } catch (err) {
      errors.push(channel + ' · ' + err.message.split('\n')[0]);
    }
  }
  throw new Error(
    'Could not launch a browser. Install Chrome or run npx playwright-core@1.66.0 install chromium\n' +
      errors.join('\n'),
  );
}

export function validateReplay(data) {
  const validChange = (c) =>
    c === null ||
    (c &&
      Number.isInteger(c.step) &&
      c.step > 0 &&
      (c.mode === 'type'
        ? [25, 50, 75, 100].includes(c.step)
        : [...modes, 'sample'].includes(c.mode) &&
          typeof c.value === 'string' &&
          c.value.length <= 1000));
  if (
    data?.schema !== 'wrapquake/1' ||
    !Array.isArray(data.cases) ||
    !data.cases.length ||
    !data.cases.every(
      (c) =>
        Number.isInteger(c?.width) &&
        c.width >= 200 &&
        c.width <= 4000 &&
        Number.isInteger(c.height) &&
        c.height >= 200 &&
        c.height <= 4000 &&
        typeof c.target?.selector === 'string' &&
        (c.target.textHash === undefined ||
          (typeof c.target.textHash === 'string' && /^[a-f0-9]{64}$/.test(c.target.textHash))) &&
        (c.target.ignore === undefined || typeof c.target.ignore === 'string') &&
        Number.isInteger(c.target.index) &&
        c.target.index >= 0 &&
        validChange(c.change),
    )
  )
    throw new Error('Expected a wrapquake/1 report with at least one valid case.');
  return data.cases;
}

const hashText = (text) => createHash('sha256').update(text).digest('hex');

async function resolveTarget(page, target) {
  const args = { target, ignore: target.ignore };
  if (!target.textHash) return { args };
  const expectedText = await page.evaluate(probe, { ...args, op: 'read' });
  if (expectedText === null) return { status: 'missing' };
  if (hashText(expectedText) !== target.textHash) return { status: 'changed' };
  return { args: { ...args, expectedText } };
}

async function screenshot(page, item, change) {
  const { args } = await resolveTarget(page, item.target);
  if (!args) return null;
  const handle = await page.evaluateHandle(probe, { ...args, op: 'show', change });
  try {
    if (!(await handle.evaluate((x) => Boolean(x)))) return null;
    const clip = await handle.evaluate(({ element }) => {
      const b = element.getBoundingClientRect();
      const w = Math.min(innerWidth, 600);
      const h = Math.min(innerHeight, 220);
      const x = Math.max(0, Math.min(innerWidth - w, Math.round(b.left + b.width / 2 - w / 2)));
      const y = Math.max(
        0,
        Math.min(
          document.documentElement.scrollHeight - h,
          Math.round(b.top + scrollY + b.height / 2 - h / 2),
        ),
      );
      return {
        clip: { x, y, width: w, height: h },
        box: { x: (b.left - x) / w, y: (b.top + scrollY - y) / h, w: b.width / w, h: b.height / h },
      };
    });
    const buffer = await page.screenshot({
      clip: clip.clip,
      fullPage: true,
      type: 'png',
      timeout: 5000,
    });
    return { src: 'data:image/png;base64,' + buffer.toString('base64'), box: clip.box };
  } finally {
    await handle.evaluate((x) => x?.restore());
    await handle.dispose();
  }
}

// The caller owns navigation, page state and viewport for this lower-level API.
export async function scanPage(page, input = {}) {
  const o = optionsFor(input);
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (o.waitFor) await page.locator(o.waitFor).first().waitFor({ state: 'visible', timeout: o.timeout });
  if (o.settle) await page.waitForTimeout(o.settle);
  await page.evaluate(async (ms) => {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Fonts did not settle.')), ms);
    });
    try {
      await Promise.race([document.fonts.ready, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }, o.timeout);

  const cases = [];
  const stats = { ...size, labels: 0, checks: 0, truncated: false };
  if (o.replay) {
    stats.unverified = o.replay.filter((c) => !c.target.textHash).length;
    for (const old of o.replay) {
      const { target, change } = old;
      const { args, status } = await resolveTarget(page, target);
      const result = args ? await page.evaluate(probe, { ...args, op: 'replay', change }) : null;
      const failure = result?.failures?.[0] || result?.baseline?.[0];
      cases.push({
        ...size,
        target,
        change,
        issue: failure?.issue ?? null,
        status:
          status || (!result ? 'missing' : result.changed ? 'changed' : failure ? 'failed' : 'passed'),
      });
      if (result && !result.changed) stats.checks += Math.max(1, result.checks);
    }
    stats.labels = new Set(o.replay.map((c) => JSON.stringify(c.target))).size;
  } else {
    const { scope, ignore, limit, maxExtra, modes, samples } = o;
    const result = await page.evaluate(probe, { scope, ignore, limit, maxExtra, modes, samples });
    stats.labels = result.rows.length;
    stats.truncated = result.truncated;
    for (const row of result.rows) {
      stats.checks += row.checks;
      if (!row.baseline.length && !row.failures.length) continue;
      const target = { ...row.target, textHash: hashText(row.source) };
      if (ignore) target.ignore = ignore;
      for (const item of [...row.baseline, ...row.failures]) {
        cases.push({ ...size, ...item, target, status: item.change ? 'failed' : 'baseline' });
      }
    }
  }
  const evidence = [];
  for (const item of cases) {
    if (evidence.length >= o.shots) break;
    if (!item.change || item.status !== 'failed') continue;
    try {
      const before = await screenshot(page, item, null);
      const after = await screenshot(page, item, item.change);
      if (before && after) evidence.push({ item, before, after });
      else stats.shotErrors = (stats.shotErrors || 0) + 1;
    } catch (e) {
      if (page.isClosed()) throw e;
      stats.shotErrors = (stats.shotErrors || 0) + 1;
    }
  }
  return { stats, cases, evidence };
}

export async function audit(url, input = {}) {
  const o = optionsFor(input);
  const parsed = new URL(url);
  if (!['http:', 'https:', 'file:'].includes(parsed.protocol))
    throw new Error('Use HTTP(S) or a local HTML file.');
  const replay = o.report === undefined ? null : validateReplay(o.report);
  const sizes = replay
    ? [...new Set(replay.map((c) => c.width + 'x' + c.height))].map((s) => s.split('x').map(Number))
    : o.widths.map((w) => [w, o.height]);
  const browser = await launchBrowser(o.browser);
  const report = {
    schema: 'wrapquake/1',
    kind: replay ? 'replay' : 'scan',
    browser: browser.version(),
    viewports: [],
    cases: [],
  };
  const evidence = [];
  try {
    for (const [width, height] of sizes) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      try {
        const page = await context.newPage();
        const response = await page.goto(parsed.href, { waitUntil: 'load', timeout: o.timeout });
        if (response && !response.ok()) throw new Error('Page returned HTTP ' + response.status() + '.');
        await page.addStyleTag({
          content: '*,*::before,*::after{transition:none!important;animation:none!important}',
        });
        const result = await scanPage(page, {
          ...o,
          shots: Math.max(0, o.shots - evidence.length),
          replay: replay?.filter((c) => c.width === width && c.height === height),
        });
        report.viewports.push(result.stats);
        report.cases.push(...result.cases);
        evidence.push(...result.evidence);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (!report.viewports.some((v) => v.labels))
    throw new Error('No visible text targets. Try --scope or --wait-for.');
  return { report, evidence };
}
