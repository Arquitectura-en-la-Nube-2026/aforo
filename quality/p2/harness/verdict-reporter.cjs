'use strict';
// node:test reporter that prints one line per case: `TC-ID | verdict` (PASS, FAIL, XFAIL, SKIP, TODO).
// The ID is the test name's first word (test names start with their ID). Subtests are printed
// indented under their case. XFAIL = an xfail() case whose known defect is still there.
// Used by quality/p2/run.sh next to the junit reporter.

module.exports = async function* verdictReporter(source) {
  const rows = [];
  const byLocation = new Map();
  const key = (d) => `${d.file}:${d.line}:${d.column}:${d.nesting}`;
  for await (const event of source) {
    const { type, data } = event;
    if (type === 'test:pass' || type === 'test:fail') {
      if (data.details?.type === 'suite') continue;
      let verdict = type === 'test:pass' ? 'PASS' : 'FAIL';
      if (data.skip !== undefined && data.skip !== false) verdict = 'SKIP';
      if (data.todo !== undefined && data.todo !== false) verdict = 'TODO';
      const row = { name: data.name, nesting: data.nesting, verdict, note: '' };
      if (type === 'test:fail') {
        const err = data.details?.error;
        row.note = String(err?.cause?.message ?? err?.message ?? '').split('\n')[0].slice(0, 200);
      }
      const pending = byLocation.get(key(data));
      if (typeof pending === 'string' && verdict === 'PASS') {
        row.verdict = 'XFAIL';
        row.note = pending;
      }
      byLocation.set(key(data), row);
      rows.push(row);
    } else if (type === 'test:diagnostic' && typeof data.message === 'string' && data.message.startsWith('xfail: ')) {
      // The diagnostic can arrive before or after the test's own event.
      const note = data.message.slice('xfail: '.length);
      const row = byLocation.get(key(data));
      if (row && row.verdict === 'PASS') {
        row.verdict = 'XFAIL';
        row.note = note;
      } else if (!row) byLocation.set(key(data), note);
    }
  }
  if (rows.length === 0) {
    yield 'no test cases ran\n';
    return;
  }
  for (const row of rows) {
    const id = row.nesting === 0 ? row.name.split(/\s+/)[0] : `  ${row.name}`;
    yield `${id} | ${row.verdict}${row.note ? ` | ${row.note}` : ''}\n`;
  }
};
