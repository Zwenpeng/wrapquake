#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, mkdir, writeFile, lstat, open, stat as fileStat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { audit } from '../src/index.js';
import { renderHTML, renderBrief, summary, coverageWarnings } from '../src/report.js';

const help = `Wrapquake · find the first extra character that breaks your UI

  wrapquake <url|file.html> [options]
  wrapquake --demo
  wrapquake http://localhost:3000 --scope "main" --widths 360,1280 --fail
  wrapquake http://localhost:3000 --replay .wrapquake/cases.json

Scan
  --widths <list>    CSS viewport widths (360,768,1280)
  --height <px>      Viewport height (850)
  --scope <css>      Only text inside matched elements (body)
  --ignore <css>     Skip matched subtrees
  --limit <n>        Maximum text targets per viewport (50)
  --max-extra <n>    Maximum characters appended per probe (24)
  --modes <list>     token,words,cjk,type or none for samples alone
  --sample <text>    Replace each label with this text, repeatable
  --wait-for <css>   Wait for the first match to be visible
  --settle <ms>      Delay after loading (250)
  --timeout <ms>     Navigation, font and selector timeout (15000)
  --browser <name>   auto, chromium, chrome or msedge
  --demo             Use the bundled boarding pass
  --replay <json>    Repeat saved cases, using saved viewport sizes

Output
  --out <dir>        Write report.html, cases.json, agent.md (.wrapquake)
  --shots <n>        Maximum screenshot pairs in HTML (8, use 0 to disable)
  --json             Print the machine-readable report on stdout
  --fail             Exit 1 on any finding. Replay always fails on unresolved cases
  --strict           Also fail for incomplete coverage or unverified replay text
  -v, --version      Show version
  -h, --help         Show help`;

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        [
          'widths',
          'height',
          'scope',
          'ignore',
          'limit',
          'max-extra',
          'modes',
          'wait-for',
          'settle',
          'timeout',
          'browser',
          'replay',
          'out',
          'shots',
        ].map((k) => [k, { type: 'string' }]),
      ),
      sample: { type: 'string', multiple: true },
      demo: { type: 'boolean' },
      json: { type: 'boolean' },
      fail: { type: 'boolean' },
      strict: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (v.version)
    return console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version);
  if (v.help || !process.argv.slice(2).length) return console.log(help);
  if (positionals.length !== (v.demo ? 0 : 1))
    throw new Error('Supply one URL, one local HTML file or --demo. See --help.');
  const target = positionals[0];
  if (target && /^[a-z][a-z0-9+.-]*:\/\//i.test(target) && !/^(https?|file):\/\//i.test(target)) {
    throw new Error('Unsupported URL scheme. Use HTTP(S) or file.');
  }
  const url = v.demo
    ? new URL('../docs/fixture.html', import.meta.url).href
    : /^(https?|file):\/\//i.test(target)
      ? target
      : pathToFileURL(target).href;
  const options = {};
  for (const key of ['height', 'limit', 'settle', 'timeout', 'shots', 'max-extra']) {
    if (v[key] !== undefined) options[key === 'max-extra' ? 'maxExtra' : key] = Number(v[key]);
  }
  for (const key of ['scope', 'ignore', 'browser', 'wait-for']) {
    if (v[key] !== undefined) options[key === 'wait-for' ? 'waitFor' : key] = v[key];
  }
  if (v.widths !== undefined) options.widths = v.widths.split(',').map(Number);
  if (v.modes !== undefined) options.modes = v.modes === 'none' ? [] : v.modes.split(',');
  if (v.sample) options.samples = v.sample;
  if (v.replay) {
    const conflicts = ['widths', 'height', 'scope', 'ignore', 'limit', 'max-extra', 'modes', 'sample'];
    if (conflicts.some((key) => v[key] !== undefined))
      throw new Error('--replay uses the saved targets, sizes and changes. Remove scan flags.');
    const contents = await readFile(v.replay, 'utf8');
    options.report = JSON.parse(contents.replace(/^\uFEFF/, ''));
  }
  const dir = resolve(v.out ?? (v.replay ? '.wrapquake/replay' : '.wrapquake'));
  const files = ['cases.json', 'agent.md', 'report.html'].map((name) => join(dir, name));
  // Directory junctions, symlinks and case aliases can name the same input.
  const source = v.replay ? await fileStat(v.replay, { bigint: true }) : null;
  const signatures = ['"schema": "wrapquake/1"', '# Wrapquake · ', '<title>Wrapquake · '];
  for (const [i, file] of files.entries()) {
    const stat = await lstat(file, { bigint: true }).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (stat && source && source.dev === stat.dev && source.ino === stat.ino)
      throw new Error('Choose another --out directory to preserve replay data.');
    if (stat && (!stat.isFile() || stat.nlink !== 1n))
      throw new Error('Refusing to replace a link or non-file at ' + file);
    if (stat) {
      const handle = await open(file, 'r');
      try {
        const prefix = Buffer.alloc(1024);
        await handle.read(prefix, 0, prefix.length, 0);
        if (!prefix.toString().includes(signatures[i]))
          throw new Error('Unrecognized file at ' + file + '. Choose another --out directory.');
      } finally {
        await handle.close();
      }
    }
  }
  const { report, evidence } = await audit(url, options);
  const json = JSON.stringify(report, null, 2);
  await mkdir(dir, { recursive: true });
  await Promise.all(
    [json + '\n', renderBrief(report), renderHTML(report, evidence)].map((content, i) =>
      writeFile(files[i], content, 'utf8'),
    ),
  );
  if (v.json) console.log(json);
  else {
    console.log('Wrapquake · ' + summary(report));
    for (const item of report.viewports) {
      console.log(`  ${item.width}px · ${item.labels} labels · ${item.checks} checks`);
    }
    console.log(
      'Report  ' + pathToFileURL(files[2]).href + '\nBrief   ' + files[1] + '\nCases   ' + files[0],
    );
  }
  const warnings = coverageWarnings(report);
  for (const warning of warnings) console.error('  ' + warning);
  if (
    (v.strict && warnings.length) ||
    ((v.fail || v.strict || v.replay) && report.cases.some((c) => c.status !== 'passed'))
  )
    process.exitCode = 1;
}

main().catch((e) => {
  console.error('Wrapquake · ' + e.message);
  process.exitCode = 2;
});
