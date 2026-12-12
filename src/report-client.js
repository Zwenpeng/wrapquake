// Inlined into the offline report. No imports, network calls or page-authored HTML.
export function mountReport(summary, briefText) {
  const get = (id) => document.getElementById(id);
  const { report, warnings } = JSON.parse(get('run-data').textContent);
  const entries = [...document.querySelectorAll('details')].map((row, i) => ({
    row,
    item: report.cases[i],
    description: row.querySelector('pre').textContent,
  }));
  const fields = ['width', 'mode', 'status'];
  let visible = entries;
  let copied;

  function filter() {
    const query = get('search').value.trim().toLowerCase();
    visible = entries.filter(({ row, description }) => {
      row.hidden =
        fields.some((key) => get(key).value && get(key).value !== row.dataset[key]) ||
        !description.toLowerCase().includes(query);
      return !row.hidden;
    });
    const count = visible.length;
    const narrowed = count !== entries.length;
    const cases = visible.map((e) => e.item);
    const lines = visible.filter((e) => e.item.status !== 'passed').map((e) => e.description);
    get('brief').value = briefText(summary({ kind: report.kind, cases }), warnings, lines);
    get('brief').hidden = true;
    get('count').textContent = count + (count === 1 ? ' case' : ' cases');
    get('empty').hidden = count > 0;
    get('save').hidden = !narrowed || !count;
    get('copy').disabled = count === 0;
    clearTimeout(copied);
    delete get('copy').dataset.caption;
    get('copy').textContent = narrowed ? 'Copy filtered brief' : 'Copy agent brief';
    if (count && !visible.some((e) => e.row.open)) visible[0].row.open = true;
  }

  const jsonURL = (data) =>
    URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  if (entries.length) {
    get('all').href = jsonURL(report);
    get('save').onclick = () => {
      const link = document.createElement('a');
      const cases = visible.map((e) => e.item);
      const viewports = report.viewports.filter((v) =>
        cases.some((c) => c.width === v.width && c.height === v.height),
      );
      link.href = jsonURL({ ...report, viewports, cases });
      link.download = 'filtered-cases.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    };
    get('reset').onclick = () => {
      for (const key of [...fields, 'search']) get(key).value = '';
      filter();
    };
    for (const key of fields) get(key).onchange = filter;
    get('search').oninput = filter;
    filter();
  }

  async function copy(button, value) {
    const initial = button.dataset.caption || button.textContent;
    button.dataset.caption = initial;
    try {
      await navigator.clipboard.writeText(value);
      button.textContent = 'Copied ✓';
      const reset = setTimeout(() => {
        button.textContent = initial;
        delete button.dataset.caption;
      }, 1600);
      if (button === get('copy')) {
        clearTimeout(copied);
        copied = reset;
      }
    } catch {
      const field = get('brief');
      field.hidden = false;
      field.value = value;
      field.select();
    }
  }

  get('copy').onclick = (event) => {
    if (entries.length) filter();
    copy(event.currentTarget, get('brief').value);
  };
  for (const { row, description } of entries) {
    const button = row.querySelector('.copy');
    button.onclick = () => copy(button, description);
  }
}
