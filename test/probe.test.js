import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser, scanPage } from '../src/index.js';
import { probe } from '../docs/probe.js';

let browser, page;
before(async () => {
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 360, height: 700 } });
});
after(async () => browser?.close());

async function fixture(html, css = '') {
  await page.setContent(`<!doctype html><style>
    body{margin:0;font:16px/24px monospace} *{box-sizing:border-box}
    #box{width:6ch;white-space:nowrap;overflow:hidden} ${css}
    </style>${html}`);
}
const scan = (options) =>
  scanPage(page, {
    settle: 0,
    shots: 0,
    modes: ['token'],
    maxExtra: 8,
    ...options,
  });

test('finds the first failing character, down to a one-character step', async () => {
  await fixture('<div id="box">ABC</div>');
  const { cases, stats } = await scan();
  assert.equal(stats.checks, 4);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].change.value, 'Nort');
  assert.equal(cases[0].issue.kind, 'clip-x');
  assert.equal(cases[0].issue.owner, '#box');
  assert.ok(cases[0].issue.px > 2);
  assert.equal((await scan({ maxExtra: 3 })).cases.length, 0);
});

test('uses the inner border edge even when the clipping box is scaled', async () => {
  for (const scale of [1, 0.8]) {
    await fixture(
      '<div id="box">ABC</div>',
      `#box{box-sizing:content-box;border:20px solid;transform:scale(${scale});transform-origin:left}`,
    );
    const { cases } = await scan();
    assert.equal(cases[0].change.step, 4);
    assert.equal(cases[0].issue.kind, 'clip-x');
  }
});

test('overflow-clip-margin extends the visible area of an overflow:clip element', async () => {
  await fixture('<div id="box">ABC</div>', '#box{overflow:clip;overflow-clip-margin:2ch}');
  assert.equal((await scan()).cases[0].change.step, 6);
});

test('a horizontal scroller still reports clipping by a vertical ancestor', async () => {
  await fixture(
    '<main><div id="box">ABCDEFGHIJKLMNOP</div></main>',
    'main{height:24px;overflow:hidden} #box{overflow-x:auto;margin-top:15px}',
  );
  const { cases } = await scan();
  assert.equal(cases.length, 1);
  assert.equal(cases[0].issue.kind, 'clip-y');
  assert.equal(cases[0].status, 'baseline');
});

test('restores whitespace, child identity, inline CSS and listeners across all probes', async () => {
  await fixture('<div id="box" style="font-size:16px!important">  ABC <i>Hi</i> d </div>');
  const before = await page.evaluate(() => {
    const el = document.querySelector('#box');
    window.child = el.firstChild;
    el.addEventListener('click', () => {
      window.hit = true;
    });
    return el.outerHTML;
  });
  const { stats } = await scan({
    modes: ['type', 'token', 'cjk', 'words'],
    samples: ['مرحبا', '最終確認'],
  });
  assert.equal(stats.labels, 3);
  assert.equal(await page.locator('#box').evaluate((e) => e.outerHTML), before);
  assert.ok(
    await page.locator('#box').evaluate((el) => {
      el.click();
      return window.child === el.firstChild && window.hit;
    }),
  );
});

test('recognizes clipped lines at an ancestor', async () => {
  await fixture(
    '<div id="card"><span id="title">Go</span></div>',
    '#card{width:8ch;height:24px;overflow:clip;overflow-wrap:anywhere}',
  );
  const { cases } = await scan({ modes: [], samples: ['Go to checkout'] });
  assert.equal(cases[0].issue.kind, 'clip-y');
  assert.equal(cases[0].issue.owner, '#card');
});

test('avoids flagging intentional ellipses, clamps and scrolling text', async () => {
  await fixture(
    '<div id="box">ABC</div><div id="clamp">One</div><div id="scroll">Two</div>',
    `
    #box{text-overflow:ellipsis}
    #clamp{width:8ch;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
    #scroll{width:6ch;overflow-x:auto;white-space:nowrap}`,
  );
  const { cases } = await scan({ modes: [], samples: ['one two three four five six seven'] });
  assert.deepEqual(cases, []);
});

test('hidden, editable and opted-out subtrees stay untouched', async () => {
  await fixture(`<p hidden>a</p><p style="opacity:0">b</p><p data-wrapquake-ignore>c</p>
    <p contenteditable>d</p><p aria-hidden="true">e</p><p class="skip">f</p>
    <textarea>g</textarea><div id="box">ok</div>`);
  assert.equal((await scan({ ignore: '.skip' })).stats.labels, 1);
});

test('catches new viewport overflow and distinguishes a sibling pushed offscreen', async () => {
  await fixture('<div id="title">A</div>', '#title{margin-left:315px;white-space:nowrap}');
  assert.equal((await scan()).cases[0].issue.kind, 'viewport');
  await fixture(
    '<main><div>A</div><aside></aside></main>',
    'main{display:flex;gap:4px}aside{min-width:320px}',
  );
  assert.equal((await scan()).cases[0].issue.kind, 'page-growth');
});

test('reports actual text collisions between adjacent columns', async () => {
  await fixture(
    '<main><div id="first">AB</div><div id="next">999</div></main>',
    'main{display:grid;grid-template-columns:5ch auto}',
  );
  const { cases } = await scan({ scope: '#first' });
  assert.equal(cases[0].issue.kind, 'collision');
  assert.equal(cases[0].issue.owner, '#next');
  assert.equal(cases[0].change.step, 4);
});

test('separates baseline clipping and increased clipping', async () => {
  await fixture('<div id="box">ABCDEFG</div>');
  const { cases } = await scan();
  assert.equal(cases[0].status, 'baseline');
  assert.equal(cases[0].change, null);
  assert.equal(cases[1].change.step, 1);
});

test('produces selectors for unusual ids, duplicate ids, and nested scopes without double counting', async () => {
  await fixture(`<main><main><div id="a:b">a</div><b id="d">1</b><b id="d">2</b>
    <span data-testid="welcome:name">D</span></main></main>`);
  const { rows } = await page.evaluate(probe, { scope: 'main', maxExtra: 1 });
  assert.equal(rows.length, 4);
  for (const row of rows) assert.equal(await page.locator(row.target.selector).count(), 1);
  assert.match(rows.at(-1).target.selector, /data-testid/);
  assert.equal((await scan({ limit: 2 })).stats.truncated, true);
});

test('keeps custom samples independent, including CJK and untrusted markup', async () => {
  await fixture('<div id="box">ABC</div>');
  const samples = ['好', '超出长度的用户显示名', '<b>long text</b>'];
  const { cases } = await scan({ modes: [], samples });
  assert.deepEqual(
    cases.map((c) => c.change.step),
    [2, 3],
  );
  assert.equal(await page.locator('b').count(), 0);
});

test('replay detects the same issue, a successful reflow, then a missing element', async () => {
  await fixture('<div id="box">ABC</div>');
  const replay = (await scan()).cases;
  assert.equal((await scan({ replay })).cases[0].status, 'failed');
  await page.addStyleTag({ content: '#box{white-space:normal;overflow-wrap:anywhere}' });
  assert.equal((await scan({ replay })).cases[0].status, 'passed');
  await fixture('<div>Different page</div>');
  assert.equal((await scan({ replay })).cases[0].status, 'missing');
});

test('replay refuses a different label even if the selector still resolves and new text fits', async () => {
  await fixture('<div id="box">PAY</div>');
  const replay = (await scan()).cases;
  assert.equal(replay.length, 1);
  assert.ok(!JSON.stringify(replay).includes('PAY'));
  await fixture('<div id="box">A</div>');
  const changed = await scan({ replay });
  assert.equal(changed.cases[0].status, 'changed');
  assert.equal(changed.stats.checks, 0);
  assert.deepEqual(changed.cases[0].target, replay[0].target);
  await fixture('<div id="box">NEW</div>', '#box{width:30ch}');
  assert.equal((await scan({ replay })).cases[0].status, 'changed');
  await fixture('<div id="box">PAY</div>', '#box{width:30ch}');
  assert.equal((await scan({ replay })).cases[0].status, 'passed');
});

test('legacy cases can replay with a visible warning about unchecked text', async () => {
  await fixture('<div id="box">ABC</div>');
  const replay = [
    { target: { selector: '#box', index: 0 }, change: { mode: 'token', step: 4, value: 'Nort' } },
  ];
  const result = await scan({ replay });
  assert.equal(result.cases[0].status, 'failed');
  assert.equal(result.stats.unverified, 1);
});

test('replay respects the original ignore selector when checking neighboring text', async () => {
  const pageHTML = '<main><div id="box">ABC</div><div class="ticker">XYZ</div></main>';
  await fixture(pageHTML, 'main{display:grid;grid-template-columns:6ch auto}');
  const replay = (await scan({ ignore: '.ticker' })).cases;
  assert.equal(replay[0].issue.kind, 'clip-x');
  await page.addStyleTag({ content: '#box{overflow:visible}' });
  assert.equal((await scan({ ignore: '.ticker' })).cases.length, 0);
  assert.equal((await scan({ replay })).cases[0].status, 'passed');
});

test('captures below-the-fold labels and restores the original DOM', async () => {
  await fixture('<div id="box">ABC</div>', '#box{margin-top:1800px}');
  const result = await scan({ shots: 1 });
  assert.equal(result.evidence.length, 1);
  const { before, after } = result.evidence[0];
  assert.match(after.src, /^data:image\/png/);
  assert.notEqual(before.src, after.src);
  assert.equal(await page.locator('#box').innerText(), 'ABC');
});

test('fails loud on a missing selector or invalid filter', async () => {
  await fixture('<div>A</div>');
  await assert.rejects(scan({ scope: '#no' }), /No elements/);
  await assert.rejects(scan({ ignore: ']!!' }), /selector/);
});
