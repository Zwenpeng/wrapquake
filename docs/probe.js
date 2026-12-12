// This function runs unchanged in the lab and inside page.evaluate().
// Keep it self-contained. All measurements are in CSS pixels.
export function probe(options = {}) {
  const {
    op = 'scan',
    scope = 'body',
    ignore,
    limit = 50,
    maxExtra = 24,
    modes = ['token', 'words', 'cjk', 'type'],
    samples = [],
    target,
    change,
  } = options;
  const excluded = [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'canvas',
    'textarea',
    'select',
    'option',
    'iframe',
    '[hidden]',
    '[aria-hidden="true"]',
    '[contenteditable]:not([contenteditable="false"])',
    '[data-wrapquake-ignore]',
  ].join(',');
  const tol = 2;
  const root = document.documentElement;
  const strings = {
    token: 'NorthwindInternational',
    words: ' for the entire team and all guests',
    cjk: '团队协作与项目管理',
  };

  function path(el) {
    const parts = [];
    for (; el; el = el.parentElement) {
      const id = el.id && '#' + CSS.escape(el.id);
      if (id && document.querySelectorAll(id).length === 1) {
        parts.unshift(id);
        break;
      }
      const testId = el.getAttribute('data-testid');
      if (testId) {
        const sel = '[data-testid="' + CSS.escape(testId) + '"]';
        if (document.querySelectorAll(sel).length === 1) {
          parts.unshift(sel);
          break;
        }
      }
      let step = CSS.escape(el.localName);
      if (el.parentElement) {
        const peers = Array.from(el.parentElement.children).filter((e) => e.localName === el.localName);
        if (peers.length > 1) step += ':nth-of-type(' + (peers.indexOf(el) + 1) + ')';
      }
      parts.unshift(step);
      if (el === document.body) break;
    }
    return parts.join(' > ');
  }

  function visible(el) {
    if (!el || !(el instanceof HTMLElement) || el.closest(excluded) || (ignore && el.closest(ignore)))
      return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      return false;
    const box = el.getBoundingClientRect();
    return box.width > 2 && box.height > 2 && getComputedStyle(el).visibility === 'visible';
  }

  function textNodes(el) {
    return Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE && n.data.trim());
  }

  function find(t) {
    const items = document.querySelectorAll(t.selector);
    if (items.length !== 1 || !visible(items[0])) return null;
    return textNodes(items[0])[t.index] || null;
  }

  function ranges(node) {
    const r = document.createRange();
    r.selectNodeContents(node);
    return Array.from(r.getClientRects()).filter((b) => b.width > 0 && b.height > 0);
  }

  function candidates() {
    const roots = document.querySelectorAll(scope);
    if (!roots.length) throw new Error('No elements match the scope selector.');
    if (ignore) document.querySelector(ignore);
    const out = [];
    for (const container of roots) {
      if (container.parentElement?.closest(scope)) continue;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (!node.data.trim() || node.data.trim().length > 240 || !visible(node.parentElement)) continue;
        if (!ranges(node).length) continue;
        if (out.length === limit) return { out, truncated: true };
        out.push(node);
      }
    }
    return { out, truncated: false };
  }

  // Compare glyph line boxes to nearby text, not overlapping parent boxes.
  function neighbors(node) {
    const other = [];
    let branch = node.parentElement;
    for (let level = 0; level < 3 && branch?.parentElement; level++, branch = branch.parentElement) {
      const peers = Array.from(branch.parentElement.children);
      const at = peers.indexOf(branch);
      for (const peer of peers.slice(Math.max(0, at - 2), at + 3)) {
        if (peer === branch || !visible(peer)) continue;
        const walker = document.createTreeWalker(peer, NodeFilter.SHOW_TEXT);
        let budget = 30;
        for (let n; budget-- && (n = walker.nextNode());) {
          if (n.data.trim() && visible(n.parentElement)) {
            const style = getComputedStyle(n.parentElement);
            if (style.textOverflow !== 'ellipsis' && !(parseInt(style.webkitLineClamp) > 0))
              other.push(n);
          }
          if (other.length === 10) return other;
        }
      }
      if (branch.parentElement === document.body) break;
    }
    return other;
  }

  function measure(node, peers) {
    const lines = ranges(node);
    const issues = [];
    const add = (kind, owner, px) => {
      if (px > tol) issues.push({ kind, owner, px: Math.round(px * 10) / 10 });
    };
    if (!lines.length) {
      add('disappeared', node.parentElement, Infinity);
      return issues;
    }
    const left = Math.min(...lines.map((r) => r.left));
    const right = Math.max(...lines.map((r) => r.right));
    const top = Math.min(...lines.map((r) => r.top));
    const bottom = Math.max(...lines.map((r) => r.bottom));
    let checkX = true,
      checkY = true;
    for (let el = node.parentElement; el && el !== root; el = el.parentElement) {
      const css = getComputedStyle(el);
      if (
        css.display === 'contents' ||
        css.display === 'inline' ||
        (css.overflowX === 'visible' && css.overflowY === 'visible')
      )
        continue;
      const b = el.getBoundingClientRect();
      // DOM ranges use viewport coordinates. CSS clips at the padding box,
      // so scale border insets and any overflow-clip-margin into that space.
      const sx = el.offsetWidth ? b.width / el.offsetWidth : 1;
      const sy = el.offsetHeight ? b.height / el.offsetHeight : 1;
      const margin = parseFloat(css.overflowClipMargin) || 0;
      const mx = css.overflowX === 'clip' ? margin : 0;
      const my = css.overflowY === 'clip' ? margin : 0;
      const dx = Math.max(
        b.left - left + sx * (parseFloat(css.borderLeftWidth) - mx),
        right - b.right + sx * (parseFloat(css.borderRightWidth) - mx),
      );
      const dy = Math.max(
        b.top - top + sy * (parseFloat(css.borderTopWidth) - my),
        bottom - b.bottom + sy * (parseFloat(css.borderBottomWidth) - my),
      );
      const clamp = Number.parseInt(css.webkitLineClamp, 10) > 0;
      const truncates = css.textOverflow === 'ellipsis' || clamp;
      if (checkX && css.overflowX !== 'visible') {
        if (!truncates && ['clip', 'hidden'].includes(css.overflowX)) add('clip-x', el, dx);
        if (dx > tol) checkX = false;
      }
      if (checkY && css.overflowY !== 'visible') {
        if (!clamp && ['clip', 'hidden'].includes(css.overflowY)) add('clip-y', el, dy);
        if (dy > tol) checkY = false;
      }
      if (!checkX && !checkY) break;
    }
    if (checkX) add('viewport', root, Math.max(right + scrollX - root.clientWidth, -left - scrollX));
    if (checkX && checkY) {
      for (const peer of peers) {
        const rects = ranges(peer);
        let depth = 0;
        for (const a of lines)
          for (const b of rects) {
            const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (y > Math.min(a.height, b.height) * 0.45) depth = Math.max(depth, x);
          }
        add('collision', peer.parentElement, depth);
      }
    }
    return issues;
  }

  function describe(issue) {
    const { kind, owner, px } = issue;
    const css = getComputedStyle(owner);
    return {
      kind,
      owner: path(owner),
      px: Number.isFinite(px) ? px : null,
      css: {
        display: css.display,
        width: css.width,
        height: css.height,
        whiteSpace: css.whiteSpace,
        overflow: css.overflow,
        overflowWrap: css.overflowWrap,
        minWidth: css.minWidth,
      },
    };
  }

  function edit(node, edit) {
    const el = node.parentElement;
    if (edit.mode === 'type') {
      const old = el.getAttribute('style');
      const size = parseFloat(getComputedStyle(el).fontSize);
      // Preserve an absent style attribute as well as its exact original spelling.
      el.setAttribute(
        'style',
        (old || '') + ';font-size:' + size * (1 + edit.step / 100) + 'px!important',
      );
      return () => (old === null ? el.removeAttribute('style') : el.setAttribute('style', old));
    }
    const old = node.data;
    node.data =
      edit.mode === 'sample' ? edit.value : old.trimEnd() + edit.value + old.slice(old.trimEnd().length);
    return () => {
      node.data = old;
    };
  }

  function* changes() {
    for (const mode of modes) {
      if (mode === 'type') {
        for (const step of [25, 50, 75, 100]) yield { mode, step };
      } else {
        const seed = strings[mode];
        const text = seed.repeat(Math.ceil(maxExtra / seed.length));
        for (let step = 1; step <= maxExtra; step++) yield { mode, step, value: text.slice(0, step) };
      }
    }
    for (const [index, value] of samples.entries()) yield { mode: 'sample', step: index + 1, value };
  }

  function inspect(node, edits) {
    const el = node.parentElement;
    const label = { selector: path(el), index: textNodes(el).indexOf(node) };
    const peers = neighbors(node);
    const before = measure(node, peers);
    const pageWidth = root.scrollWidth;
    const baseline = before.map((i) => ({ target: label, issue: describe(i), change: null }));
    const failures = [];
    const failedModes = new Set();
    let checks = 0;
    for (const mutation of edits) {
      if (failedModes.has(mutation.mode)) continue;
      const restore = edit(node, mutation);
      try {
        checks++;
        let hit = measure(node, peers).find(
          (i) => !before.some((b) => b.kind === i.kind && b.owner === i.owner && i.px <= b.px + tol),
        );
        // A growing label can push a sibling outside the page while still fitting itself.
        if (!hit && root.scrollWidth > pageWidth + tol) {
          hit = { kind: 'page-growth', owner: root, px: root.scrollWidth - pageWidth };
        }
        if (hit) {
          failures.push({ target: label, change: mutation, issue: describe(hit) });
          if (mutation.mode !== 'sample' && op !== 'sweep') failedModes.add(mutation.mode);
        }
      } finally {
        restore();
      }
    }
    const row = { target: label, baseline, failures, checks };
    if (op === 'sweep') row.edits = edits;
    if (op === 'scan' && (baseline.length || failures.length)) row.source = node.data.trim();
    return row;
  }

  if (op === 'scan' || op === 'sweep') {
    const { out, truncated } = candidates();
    const tests = [...changes()];
    return { rows: out.map((n) => inspect(n, tests)), truncated };
  }
  const node = find(target);
  if (!node) return null;
  if (op === 'read') return node.data.trim();
  // The app can re-render between reading a label and applying the mutation.
  if (options.expectedText !== undefined && node.data.trim() !== options.expectedText)
    return op === 'replay' ? { changed: true } : null;
  if (op === 'replay') return inspect(node, change ? [change] : []);
  if (op === 'show') {
    const restore = change ? edit(node, change) : () => {};
    return { restore, element: node.parentElement };
  }
  throw new Error('Unknown probe operation.');
}
