// Builds quality/p4/security/candidates.md (C4, measure X4) from the artifacts of the p4-security-scans
// workflow: a deduplicated pre-triage list with NO verdicts (confirmed / false positive is Sergio's triage).
//   node build-candidates.mjs <scans-dir> <out.md> [--sha <sha>] [--run <id>]
//   node build-candidates.mjs --selftest
// <scans-dir> is searched recursively for: semgrep.json, trivy-fs.json, trivy-config.json,
// trivy-image-<svc>.json, npm-audit-prod.json, npm-audit-full.json, zap-<name>.json, zap-<name>.unreachable.
// Listed: every high/critical finding of any tool, plus every Semgrep finding in services/gateway and
// services/orders (any severity, one row each). Everything else is counted, not listed.
// Node 24, no dependencies, no network, no GCP.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SEV_ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4, unknown: 5 };
const norm = (s) => {
  const v = String(s || 'unknown').toLowerCase();
  if (v === 'error') return 'high';
  if (v === 'warning' || v === 'moderate') return 'medium';
  return v in SEV_ORDER ? v : 'unknown';
};

function walk(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    statSync(p).isDirectory() ? out.push(...walk(p)) : out.push(p);
  }
  return out;
}
const readJson = (p) => {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
};

const isTestPath = (f) => /(^|\/)(test|tests|__tests__|e2e|mock-server)\/|\.(spec|test)\.[jt]sx?$/.test(f);
const isGatewayOrOrders = (f) => /^(\.\/)?services\/(gateway|orders)\//.test(f);

// Pre-triage group: mechanical, by tool and rule keywords.
function groupOf(f) {
  const r = `${f.rule} ${f.title || ''}`.toLowerCase();
  if (f.kind === 'secret') return 'secrets';
  if (f.kind === 'misconfig') return 'infrastructure / container configuration';
  if (f.kind === 'dependency') return 'vulnerable dependency';
  if (f.tool === 'zap') return 'web hardening (headers, cookies, disclosure)';
  if (/inject|sqli|sql|command|exec|eval|rce|traversal|ssrf|xss|redirect/.test(r)) return 'injection / input handling';
  if (/jwt|auth|token|crypto|hash|secret|password|cors|csrf/.test(r)) return 'authn / crypto / session';
  return 'code (SAST, other)';
}

export function collect(dir) {
  const files = walk(dir);
  const by = (re) => files.filter((p) => re.test(path.basename(p)));
  const findings = [];
  const notes = [];
  const counts = {}; // tool -> severity -> n (all findings, listed or not)
  const bump = (tool, sev) => { counts[tool] ??= {}; counts[tool][sev] = (counts[tool][sev] || 0) + 1; };

  const prodPkgs = new Set();
  const fullPkgs = new Set();
  const auditNames = (j) => Object.keys((j && j.vulnerabilities) || {});
  for (const p of by(/^npm-audit-prod\.json$/)) auditNames(readJson(p)).forEach((n) => prodPkgs.add(n));
  for (const p of by(/^npm-audit-full\.json$/)) auditNames(readJson(p)).forEach((n) => fullPkgs.add(n));
  const haveAudit = prodPkgs.size + fullPkgs.size > 0 || by(/^npm-audit-/).length > 0;
  const scope = (pkg) => {
    if (prodPkgs.has(pkg)) return 'production';
    if (fullPkgs.has(pkg)) return 'dev-only';
    return haveAudit ? 'unknown (not flagged by npm audit)' : 'unknown';
  };

  for (const p of by(/^semgrep\.json$/)) {
    const j = readJson(p);
    if (!j) { notes.push(`${p}: unreadable`); continue; }
    for (const e of j.errors || []) notes.push(`semgrep error: ${typeof e === 'string' ? e : e.message || e.type}`);
    for (const x of j.results || []) {
      const sev = norm(x.extra?.severity);
      bump('semgrep', sev);
      const file = x.path;
      findings.push({
        tool: 'semgrep', kind: 'sast', rule: x.check_id, title: x.extra?.message?.split('\n')[0]?.slice(0, 100),
        sev, where: `${file}:${x.start?.line ?? '?'}`, file,
        scope: isTestPath(file) ? 'dev-only (test code)' : 'production',
        reach: isGatewayOrOrders(file) ? 'unknown: trace from route handler to this line' : 'unknown: not traced',
        individual: isGatewayOrOrders(file),
      });
    }
  }

  const trivy = (p, tool, imageScope) => {
    const j = readJson(p);
    if (!j) { notes.push(`${p}: unreadable`); return; }
    for (const t of j.Results || []) {
      for (const v of t.Vulnerabilities || []) {
        const sev = norm(v.Severity);
        bump(tool, sev);
        findings.push({
          tool, kind: 'dependency', rule: v.VulnerabilityID, title: v.Title?.slice(0, 100), sev,
          where: `${v.PkgName}@${v.InstalledVersion}${v.FixedVersion ? ` (fixed ${v.FixedVersion})` : ''} in ${t.Target}`,
          pkg: v.PkgName,
          scope: imageScope || scope(v.PkgName),
          reach: 'unknown: needs the call path from a public route',
        });
      }
      for (const s of t.Secrets || []) {
        const sev = norm(s.Severity);
        bump(tool, sev);
        findings.push({ tool, kind: 'secret', rule: s.RuleID, title: s.Title, sev, where: `${t.Target}:${s.StartLine ?? '?'}`,
          scope: isTestPath(t.Target) ? 'dev-only (test code)' : (imageScope || 'production'), reach: 'unknown: check whether the value is live' });
      }
      for (const m of t.Misconfigurations || []) {
        const sev = norm(m.Severity);
        bump(tool, sev);
        findings.push({ tool, kind: 'misconfig', rule: m.ID, title: m.Title, sev,
          where: `${t.Target}:${m.CauseMetadata?.StartLine ?? '?'}`, scope: 'production (infrastructure / build config)',
          reach: 'unknown: configuration, not a route' });
      }
    }
  };
  for (const p of by(/^trivy-fs\.json$/)) trivy(p, 'trivy-fs');
  for (const p of by(/^trivy-config\.json$/)) trivy(p, 'trivy-config');
  for (const p of by(/^trivy-image-.*\.json$/)) {
    trivy(p, `trivy-image(${path.basename(p).replace(/^trivy-image-|\.json$/g, '')})`, 'production (runtime image)');
  }

  // npm audit: one row per package (the advisories it carries are listed in the rule column).
  for (const p of by(/^npm-audit-prod\.json$/)) {
    const j = readJson(p);
    for (const [name, v] of Object.entries(j?.vulnerabilities || {})) {
      const sev = norm(v.severity);
      bump('npm-audit', sev);
      const ids = (v.via || []).filter((x) => typeof x === 'object').map((x) => (x.url || '').split('/').pop() || x.title).filter(Boolean);
      findings.push({
        tool: 'npm-audit', kind: 'dependency', rule: ids.length ? ids.join(', ') : `via ${(v.via || []).join(', ')}`, sev,
        where: `${name}${v.isDirect ? ' (direct)' : ' (transitive)'}${v.fixAvailable ? '' : ', no fix available'}`, pkg: name,
        scope: 'production', reach: 'unknown: needs the call path from a public route',
      });
    }
  }
  for (const p of by(/^npm-audit-full\.json$/)) {
    for (const [name, v] of Object.entries(readJson(p)?.vulnerabilities || {})) {
      if (!prodPkgs.has(name)) bump('npm-audit(dev-only)', norm(v.severity));
    }
  }

  for (const p of by(/^zap-.*\.json$/)) {
    const j = readJson(p);
    const target = path.basename(p).replace(/^zap-|\.json$/g, '');
    if (!j) { notes.push(`${p}: unreadable`); continue; }
    for (const s of j.site || []) for (const a of s.alerts || []) {
      const sev = ({ '3': 'high', '2': 'medium', '1': 'low', '0': 'info' })[String(a.riskcode)] || 'unknown';
      bump(`zap(${target})`, sev);
      findings.push({ tool: `zap(${target})`, kind: 'dast', rule: `${a.pluginid} ${a.alert}`, title: a.alert, sev,
        where: `${s['@name'] || target} (${(a.instances || []).length} instance(s))`, scope: 'production',
        reach: 'yes: observed on the public URL' });
    }
  }
  for (const p of by(/^zap-.*\.unreachable$/)) notes.push(`${path.basename(p, '.unreachable')}: not reachable at scan time (environment off); no DAST result`);

  // Select and deduplicate: same tool family + rule + location collapses; the same CVE/package seen by
  // several tools collapses into one row naming every tool.
  const selected = findings.filter((f) => f.sev === 'critical' || f.sev === 'high' || f.individual);
  const merged = new Map();
  for (const f of selected) {
    const key = f.kind === 'dependency' ? `dep|${f.rule}|${f.pkg}` : `${f.tool}|${f.rule}|${f.where}`;
    const m = merged.get(key);
    if (m) { if (!m.tools.includes(f.tool)) m.tools.push(f.tool); m.n += 1; continue; }
    merged.set(key, { ...f, tools: [f.tool], n: 1 });
  }
  const rows = [...merged.values()];
  // Order: SAST in gateway/orders first, then everything else by severity (critical first).
  rows.sort((a, b) => {
    const ai = a.individual ? 0 : 1, bi = b.individual ? 0 : 1;
    return ai - bi || SEV_ORDER[a.sev] - SEV_ORDER[b.sev] || a.where.localeCompare(b.where);
  });
  rows.forEach((r, i) => { r.id = `CAND-${String(i + 1).padStart(3, '0')}`; });
  return { rows, counts, notes, files: files.length };
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

export function render({ rows, counts, notes, files }, meta = {}) {
  const L = [];
  L.push('# C4 security scan candidates (pre-triage, no verdicts)', '');
  L.push(`Generated by \`quality/p4/security/build-candidates.mjs\` from the artifacts of the \`p4-security-scans\` workflow.`);
  L.push(`Source: ${meta.sha ? `commit \`${meta.sha}\`` : 'commit unknown'}${meta.run ? `, run ${meta.run}` : ''}, ${files} scan file(s).`);
  L.push('Listed: all high/critical findings of every tool, plus every Semgrep finding in `services/gateway` and `services/orders`.');
  L.push('Nothing here is confirmed or a false positive: that is Sergio\'s triage with exploits (X4). "Reachable" is a pointer for that triage, not a conclusion.', '');
  L.push('## Counts of all findings per tool (listed or not)', '');
  const tools = Object.keys(counts).sort();
  if (!tools.length) L.push('No scan output found.');
  else {
    L.push('| tool | critical | high | medium | low | info | unknown |', '|---|---|---|---|---|---|---|');
    for (const t of tools) L.push(`| ${t} | ${['critical', 'high', 'medium', 'low', 'info', 'unknown'].map((s) => counts[t][s] || 0).join(' | ')} |`);
  }
  if (notes.length) { L.push('', '## Notes', '', ...notes.map((n) => `- ${cell(n)}`)); }
  L.push('', `## Candidates (${rows.length})`, '');
  L.push('| id | tool | rule/CVE | severity | file:line or package | production or dev-only | reachable from a public route? | suggested group |', '|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    L.push(`| ${r.id} | ${cell(r.tools.join(', '))} | ${cell(r.rule)} | ${r.sev} | ${cell(r.where)} | ${cell(r.scope)} | ${cell(r.reach)} | ${groupOf(r)} |`);
  }
  L.push('');
  return L.join('\n');
}

function selftest() {
  const d = mkdtempSync(path.join(tmpdir(), 'cand-'));
  const w = (n, o) => { mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); writeFileSync(path.join(d, n), JSON.stringify(o)); };
  w('scan-semgrep/semgrep.json', { results: [
    { check_id: 'x.sql-injection', path: 'services/orders/src/a.ts', start: { line: 7 }, extra: { severity: 'WARNING', message: 'sql' } },
    { check_id: 'x.other', path: 'apps/web/src/b.ts', start: { line: 1 }, extra: { severity: 'WARNING', message: 'm' } },
    { check_id: 'x.hi', path: 'apps/web/test/c.ts', start: { line: 2 }, extra: { severity: 'ERROR', message: 'm' } }] });
  const vuln = { Target: 'package-lock.json', Vulnerabilities: [{ VulnerabilityID: 'CVE-1', PkgName: 'lodash', InstalledVersion: '1', Severity: 'HIGH' }, { VulnerabilityID: 'CVE-2', PkgName: 'dev', InstalledVersion: '1', Severity: 'LOW' }] };
  w('scan-trivy-fs/trivy-fs.json', { Results: [vuln] });
  w('scan-trivy-image-gateway/trivy-image-gateway.json', { Results: [vuln] });
  w('scan-npm-audit/npm-audit-prod.json', { vulnerabilities: { lodash: { severity: 'high', isDirect: false, via: [{ url: 'https://github.com/advisories/GHSA-1' }] } } });
  w('scan-npm-audit/npm-audit-full.json', { vulnerabilities: { lodash: { severity: 'high', via: [] }, dev: { severity: 'low', via: [] } } });
  w('scan-zap-web/zap-web.json', { site: [{ '@name': 'https://w', alerts: [{ pluginid: '10038', alert: 'CSP missing', riskcode: '2', instances: [{}] }] }] });
  writeFileSync(path.join(d, 'zap-gateway.unreachable'), 'off');
  const r = collect(d);
  const eq = (a, b, m) => { if (a !== b) throw new Error(`selftest ${m}: ${a} != ${b}`); };
  eq(r.rows[0].where, 'services/orders/src/a.ts:7', 'gateway/orders SAST first');
  eq(r.rows.length, 4, 'rows (orders SAST, test-code ERROR, CVE-1 merged, npm GHSA-1)');
  const cve = r.rows.find((x) => x.rule === 'CVE-1');
  eq(cve.tools.length >= 2, true, 'CVE-1 merged across tools');
  eq(cve.scope, 'production', 'CVE-1 scope');
  eq(r.rows.find((x) => x.rule === 'x.hi').scope, 'dev-only (test code)', 'test path');
  eq(r.notes.length, 1, 'unreachable note');
  eq(render(r).includes('CAND-001'), true, 'render');
  console.log('selftest ok');
}

const args = process.argv.slice(2);
if (args[0] === '--selftest') selftest();
else if (args.length >= 2) {
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const res = collect(args[0]);
  mkdirSync(path.dirname(path.resolve(args[1])), { recursive: true });
  writeFileSync(args[1], render(res, { sha: opt('--sha'), run: opt('--run') }));
  console.log(`candidates: ${res.rows.length} rows from ${res.files} file(s) -> ${args[1]}`);
} else if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  console.error('usage: build-candidates.mjs <scans-dir> <out.md> [--sha S] [--run ID] | --selftest');
  process.exit(2);
}
