// Traceability reporter: FR -> tests -> verdicts, FRs without tests, and one row per TC.
// Also the tag linter: a violation fails the run (works with --list and with merge-reports).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase } from '@playwright/test/reporter';
import { ALLOWED_TAGS, FEATURE_TAGS, FR_IDS, REQUIREMENTS, type FrId } from '../requirements';

type Verdict = 'pass' | 'fail' | 'xfail' | 'inconclusive' | 'not-run';
type FrVerdict = 'PASS' | 'FAIL' | 'PARTIAL' | 'INCONCLUSIVE' | 'NOT RUN' | 'NOT VERIFIED';

interface TcRow {
  tcId: string;
  title: string;
  project: string;
  tags: string[];
  frs: FrId[];
  smoke: boolean;
  verdict: Verdict;
  note: string;
}

interface Options {
  outputDir?: string;
}

const TITLE_RE = /^TC-(F[1-5]|SC[12])-\d{2} /;
const SMOKE_TITLE_RE = /^TC-SMOKE-\d{2} /;
const ONE_LINE = (s: string | undefined, max = 160) =>
  (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cell = (s: string) => s.replace(/\|/g, '\\|');

function verdictOf(test: TestCase): { verdict: Verdict; note: string } {
  const result = test.results.at(-1);
  if (!result) return { verdict: 'not-run', note: 'no result' };
  const annotations = [...(result.annotations ?? []), ...test.annotations];
  if (result.status === 'skipped') {
    const reason =
      annotations.find((a) => a.type === 'skip' || a.type === 'fixme')?.description ?? '';
    return {
      verdict: reason.startsWith('INCONCLUSIVE') ? 'inconclusive' : 'not-run',
      note: ONE_LINE(reason) || 'skipped',
    };
  }
  if (result.status === 'interrupted') return { verdict: 'not-run', note: 'interrupted' };
  const failedRun = result.status === 'failed' || result.status === 'timedOut';
  const error = ONE_LINE(result.errors[0]?.message ?? result.error?.message);
  if (test.expectedStatus === 'failed') {
    const knownDefect = annotations.find((a) => a.type === 'fail')?.description;
    return failedRun
      ? {
          verdict: 'xfail',
          note: ONE_LINE(`confirmed defect${knownDefect ? `: ${knownDefect}` : ''}`),
        }
      : { verdict: 'fail', note: 'XPASS: test.fail() passed (defect not reproduced)' };
  }
  return failedRun ? { verdict: 'fail', note: error } : { verdict: 'pass', note: '' };
}

function frVerdict(rows: TcRow[]): FrVerdict {
  if (rows.length === 0) return 'NOT VERIFIED';
  const n = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
  if (n('fail') + n('xfail') > 0) return 'FAIL';
  if (n('pass') === rows.length) return 'PASS';
  if (n('pass') > 0) return 'PARTIAL';
  return n('inconclusive') > 0 ? 'INCONCLUSIVE' : 'NOT RUN';
}

export default class TraceabilityReporter implements Reporter {
  private suite?: Suite;
  private readonly outputDir: string;

  constructor(options: Options = {}) {
    this.outputDir = options.outputDir ?? path.resolve(__dirname, '../../../reports/p3');
  }

  printsToStdio(): boolean {
    return false;
  }

  onBegin(_config: FullConfig, suite: Suite): void {
    this.suite = suite;
  }

  async onEnd(_result: FullResult): Promise<{ status?: FullResult['status'] } | void> {
    const tests = this.suite?.allTests() ?? [];
    const violations: string[] = [];
    const rows: TcRow[] = [];
    const seen = new Map<string, string>();

    for (const test of tests) {
      const title = test.title;
      const where = `${path.relative(process.cwd(), test.location.file)}:${test.location.line} "${title}"`;
      const tags = [...new Set(test.tags)];
      const smoke = tags.includes('@smoke');
      for (const tag of tags)
        if (!ALLOWED_TAGS.has(tag)) violations.push(`${where}: unknown tag ${tag}`);
      const tcId = /^(TC-[A-Z0-9]+-\d{2}) /.exec(title)?.[1] ?? '';
      if (smoke ? !SMOKE_TITLE_RE.test(title) && !TITLE_RE.test(title) : !TITLE_RE.test(title)) {
        violations.push(
          `${where}: title must start with "TC-F<1-5>-NN ", "TC-SC<1-2>-NN " (or "TC-SMOKE-NN " with @smoke)`,
        );
      }
      const features = tags.filter((t) => (FEATURE_TAGS as readonly string[]).includes(t));
      if (!smoke && features.length !== 1)
        violations.push(
          `${where}: needs exactly one feature tag (@F1..@F5 or @SC), has ${features.length}`,
        );
      if (!smoke && features.length === 1 && tcId) {
        const expected = tcId.startsWith('TC-SC') ? '@SC' : `@${tcId.split('-')[1]}`;
        if (features[0] !== expected)
          violations.push(
            `${where}: TC-ID ${tcId} needs feature tag ${expected}, has ${features[0]}`,
          );
      }
      if (!tags.includes('@api') && !tags.includes('@ui'))
        violations.push(`${where}: needs @api or @ui`);
      const frs = tags
        .filter((t) => /^@FR-\d{2}$/.test(t) && ALLOWED_TAGS.has(t))
        .map((t) => t.slice(1) as FrId);
      if (!smoke && frs.length === 0) violations.push(`${where}: needs at least one @FR-xx tag`);
      if (tcId) {
        const key = tcId;
        const other = seen.get(key);
        if (other && other !== test.id) violations.push(`${where}: duplicate TC-ID ${tcId}`);
        seen.set(key, test.id);
      }
      const { verdict, note } = verdictOf(test);
      rows.push({
        tcId: tcId || '(no TC-ID)',
        title,
        project: test.parent.project()?.name ?? '',
        tags,
        frs,
        smoke,
        verdict,
        note,
      });
    }

    const matrix = FR_IDS.map((id) => {
      const req = REQUIREMENTS[id];
      const frRows = rows.filter((r) => r.frs.includes(id));
      const count = (v: Verdict) => frRows.filter((r) => r.verdict === v).length;
      return {
        id,
        feature: req.feature,
        text: req.text,
        assumption: req.assumption,
        tests: frRows.map((r) => r.tcId),
        pass: count('pass'),
        fail: count('fail'),
        xfail: count('xfail'),
        inconclusive: count('inconclusive'),
        notRun: count('not-run'),
        verdict: frVerdict(frRows),
        semiAutomatic: undefined as
          undefined | { verdict: string; observedN?: number; note?: string },
      };
    });

    // FR-16: semi-automatic oracle from the mock's request journal (tools/psp-journal.mjs).
    const journalPath = path.join(this.outputDir, 'fr16-journal.json');
    if (existsSync(journalPath)) {
      try {
        const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
          verdict: string;
          observedN?: number;
          note?: string;
        };
        const row = matrix.find((m) => m.id === 'FR-16');
        if (row) row.semiAutomatic = journal;
      } catch (error) {
        violations.push(`${journalPath}: unreadable (${(error as Error).message})`);
      }
    }

    const withoutTests = matrix.filter((m) => m.tests.length === 0).map((m) => m.id);
    const smokeOnly = rows.filter((r) => r.smoke && r.frs.length === 0);
    const md: string[] = [];
    md.push('## P3 traceability matrix', '');
    md.push(
      '| FR | F | Requirement | [A] | Tests | pass | fail | xfail | inconcl. | not run | Verdict |',
    );
    md.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const m of matrix) {
      const semi = m.semiAutomatic
        ? ` · semi-automatic oracle: ${m.semiAutomatic.verdict}${m.semiAutomatic.observedN !== undefined ? ` (N=${m.semiAutomatic.observedN})` : ''}${m.semiAutomatic.note ? ` — ${m.semiAutomatic.note}` : ''}`
        : '';
      md.push(
        `| ${m.id} | ${m.feature} | ${cell(ONE_LINE(m.text, 90))} | ${m.assumption ?? ''} | ${m.tests.length} | ${m.pass} | ${m.fail} | ${m.xfail} | ${m.inconclusive} | ${m.notRun} | **${m.verdict}**${cell(semi)} |`,
      );
    }
    md.push(
      '',
      `**FR without tests (${withoutTests.length})**: ${withoutTests.length ? withoutTests.join(', ') : 'none'}`,
      '',
    );
    md.push('### Test cases', '', '| TC-ID | tags | verdict | note |', '|---|---|---|---|');
    for (const r of rows.filter((x) => !(x.smoke && x.frs.length === 0))) {
      md.push(`| ${r.tcId} | ${r.tags.join(' ')} | ${r.verdict} | ${cell(r.note)} |`);
    }
    if (smokeOnly.length) {
      md.push(
        '',
        '### Smoke checks (not in the matrix)',
        '',
        '| TC-ID | tags | verdict | note |',
        '|---|---|---|---|',
      );
      for (const r of smokeOnly)
        md.push(`| ${r.tcId} | ${r.tags.join(' ')} | ${r.verdict} | ${cell(r.note)} |`);
    }
    const totals = (['pass', 'fail', 'xfail', 'inconclusive', 'not-run'] as Verdict[]).map(
      (v) => `${v} ${rows.filter((r) => r.verdict === v).length}`,
    );
    md.push('', `Tests: ${rows.length} (${totals.join(', ')}).`);
    if (violations.length)
      md.push('', '### Tag/title violations (run failed)', '', ...violations.map((v) => `- ${v}`));
    const markdown = `${md.join('\n')}\n`;

    mkdirSync(this.outputDir, { recursive: true });
    writeFileSync(path.join(this.outputDir, 'traceability.md'), markdown);
    writeFileSync(
      path.join(this.outputDir, 'traceability.json'),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), requirements: matrix, frWithoutTests: withoutTests, tests: rows, violations }, null, 2)}\n`,
    );
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);

    for (const r of rows)
      process.stdout.write(
        `  ${r.tcId.padEnd(12)} ${r.verdict.padEnd(12)} [${r.project}] ${r.tags.join(' ')}\n`,
      );
    process.stdout.write(
      `Traceability: ${rows.length} tests, ${withoutTests.length} FR without tests -> ${path.join(this.outputDir, 'traceability.md')}\n`,
    );
    if (violations.length) {
      process.stderr.write(
        `Traceability: ${violations.length} tag/title violation(s):\n${violations.map((v) => `  - ${v}`).join('\n')}\n`,
      );
      process.exitCode = 1;
      return { status: 'failed' };
    }
  }
}
