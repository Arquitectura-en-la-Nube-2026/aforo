// Generates tablas-evidencia.md from evidence/INDEX.md, each run's metrics.json and verdict.txt.
// Usage: node quality/p4/report/gen-tables.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ev = join(here, '..', 'evidence');
const rows = readFileSync(join(ev, 'INDEX.md'), 'utf8')
  .split('\n')
  .filter((l) => l.startsWith('| ') && !l.startsWith('| run-id') && !l.startsWith('|---'))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));

const fmt = (v) => (v === null || v === undefined ? 'n/d' : Number.isInteger(v) ? String(v) : String(v));
const mval = (m, k) => fmt(m?.measures?.[k]?.value);

const parse = (id) => {
  const m = id.match(/^([a-z0-9]+)-([a-z0-9]+)-([a-z0-9]+)-r(\d+)$/);
  return m ? { phase: m[3], rep: Number(m[4]), variant: m[2] } : { phase: '', rep: '', variant: '' };
};
const role = (id, p) => {
  if (id.startsWith('smoke')) return 'humo';
  if (id === 'c2-d-base-r1') return 'no verificado (1 rep, indicativa)';
  if (id === 'c1-f-base-r1') return 'anulada (DEVIATIONS 6)';
  if (p.phase === 'cal') return 'calibracion';
  if (p.variant === 'f' || p.variant === 'k') return 'exploratoria (REPORT)';
  return p.rep === 0 ? 'condicionamiento (r0, descartado)' : 'contada';
};

const D_NOTE = (id, v) => (id === 'c2-d-base-r1' ? `no verificado (1 rep, indicativa; el job registró ${v.split(' ')[0]})` : v);
const out = [];
out.push('# Tablas de evidencia (generadas)');
out.push('');
out.push('Generado por `quality/p4/report/gen-tables.mjs` a partir de `quality/p4/evidence/INDEX.md`, `metrics.json` y `verdict.txt` de cada corrida. No editar a mano.');
out.push('');
out.push('## Todas las corridas');
out.push('');
out.push('| Run ID | Escenario | Variante | Fase | Rep | Rol | Veredicto | M1 (ms) | M2 (ms) | M3 | M4 | M6 (ms) | SHA git |');
out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
const byKey = {};
for (const [id, scen, verdict, sha] of rows) {
  const p = parse(id);
  const mp = join(ev, id, 'metrics.json');
  const m = existsSync(mp) ? JSON.parse(readFileSync(mp, 'utf8')) : null;
  const isC1 = scen.startsWith('C1');
  const cells = isC1 && m ? ['M1', 'M2', 'M3', 'M4', 'M6'].map((k) => mval(m, k)) : ['n/d', 'n/d', 'n/d', 'n/d', 'n/d'];
  out.push(`| ${id} | ${scen} | ${p.variant.toUpperCase()} | ${p.phase} | ${p.rep} | ${role(id, p)} | ${D_NOTE(id, verdict)} | ${cells.join(' | ')} | ${sha} |`);
  if (isC1 && m && p.phase !== 'cal' && p.rep >= 1 && !['f', 'k'].includes(p.variant)) {
    (byKey[`${scen}-${p.phase}`] ||= []).push({ id, p, m, verdict });
  }
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
out.push('');
out.push('## C1: mediana de las repeticiones contadas (r1..r3)');
out.push('');
out.push('| Escenario | Fase | Reps | M1 por rep (ms) | M1 mediana (ms) | M6 por rep (ms) | M6 mediana (ms) | M3 max | M4 max |');
out.push('|---|---|---|---|---|---|---|---|---|');
for (const [key, runs] of Object.entries(byKey)) {
  if (runs.length < 3) continue;
  runs.sort((a, b) => a.p.rep - b.p.rep);
  const g = (k) => runs.map((r) => r.m.measures?.[k]?.value);
  const num = (a) => a.every((x) => typeof x === 'number');
  const m1 = g('M1'); const m6 = g('M6'); const m3 = g('M3'); const m4 = g('M4');
  const [scen, phase] = key.split(/-(?=[^-]+$)/);
  out.push(`| ${scen} | ${phase} | ${runs.map((r) => 'r' + r.p.rep).join('/')} | ${m1.map(fmt).join('/')} | ${num(m1) ? median(m1) : 'n/d'} | ${m6.map(fmt).join('/')} | ${num(m6) ? median(m6) : 'n/d'} | ${num(m3) ? Math.max(...m3) : 'n/d'} | ${num(m4) ? Math.max(...m4) : 'n/d'} |`);
}
out.push('');
out.push('Notas: M6 de C1-N es el p95 de entrada (k6) de cada rep; `C1.M6` en `thresholds.json` = 2 x mediana de esos tres valores (commit 2e23a64). Las filas `r0` y de calibracion no cuentan para ningun veredicto. Las corridas C1-F y C1-K son REPORT (sin veredicto); `c1-f-base-r1` esta anulada (DEVIATIONS 6).');
out.push('');
out.push('## Lineas de veredicto (verdict.txt, ultima linea de cada corrida)');
out.push('');
out.push('| Run ID | Linea de veredicto |');
out.push('|---|---|');
for (const [id] of rows) {
  const vp = join(ev, id, 'verdict.txt');
  if (!existsSync(vp)) continue;
  const lines = readFileSync(vp, 'utf8').trim().split('\n');
  out.push(`| ${id} | ${lines[lines.length - 1].replace(/\|/g, '\\|')}${id === 'c2-d-base-r1' ? ' (no verificado: 1 rep, indicativa)' : ''} |`);
}
out.push('## Amenazas a la validez registradas');
out.push('');
out.push('`c2-a-cal-r0` y `c2-d-cal-r0` cubren la calibración de A/B y C/D; `c1-n-cal-r2` quedó anulada por un escaneo ZAP solapado (se repitió como `c1-n-cal-r3`); `c1-p-cal-r1` falló por el arranque del calentamiento (corregido, `c1-p-cal-r2` pasa); `c1-f-base-r1` se anuló (DEVIATIONS 6).');
out.push('');
writeFileSync(join(here, 'tablas-evidencia.md'), out.join('\n'));
console.log(`tablas-evidencia.md: ${rows.length} runs`);
