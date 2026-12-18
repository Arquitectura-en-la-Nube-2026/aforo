# Tablas de evidencia (generadas)

Generado por `quality/p4/report/gen-tables.mjs` a partir de `quality/p4/evidence/INDEX.md`, `metrics.json` y `verdict.txt` de cada corrida. No editar a mano.

## Todas las corridas

| Run ID | Escenario | Variante | Fase | Rep | Rol | Veredicto | M1 (ms) | M2 (ms) | M3 | M4 | M6 (ms) | SHA git |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| smoke-x-base-r0 | SMOKE-x | X | base | 0 | humo | REPORT | n/d | n/d | n/d | n/d | n/d | b951c277a8a4 |
| c1-p-cal-r0 | C1-P | P | cal | 0 | calibracion | INCOMPLETE | n/d | n/d | 0 | 0 | n/d | fcd0aeb4d048 |
| c1-f-base-r1 | C1-F | F | base | 1 | anulada (DEVIATIONS 6) | REPORT | 1220 | 777 | 0 | 0 | 10936.195 | c21a525057db |
| c1-p-cal-r1 | C1-P | P | cal | 1 | calibracion | CAL-FAIL | 622 | 293 | 0 | 0 | 6765.438 | 645dd4a4018e |
| c1-p-cal-r2 | C1-P | P | cal | 2 | calibracion | CAL-PASS | 588 | 212 | 0 | 0 | 1340.195 | b4122d0f79e9 |
| c1-p-base-r0 | C1-P | P | base | 0 | condicionamiento (r0, descartado) | FAIL | 673 | 296 | 0 | 0 | 1375.969 | 3359f76ed450 |
| c1-f-base-r2 | C1-F | F | base | 2 | exploratoria (REPORT) | REPORT (warm open; cal c1-p-cal-r2) | 704 | 140 | 0 | 0.001 | 1718.193 | e336a7dc4a33 |
| c1-n-cal-r2 | C1-N | N | cal | 2 | calibracion | CAL-PASS | 178 | 12 | 0 | 0 | 310.365 | 9dfbafa0d85a |
| c1-n-cal-r3 | C1-N | N | cal | 3 | calibracion | CAL-PASS | 178 | 13 | 0 | 0 | 348.134 | b5255cafdd36 |
| c1-n-base-r0 | C1-N | N | base | 0 | condicionamiento (r0, descartado) | PASS | 151 | 11 | 0 | 0 | 289.224 | b4555784e20d |
| c1-n-base-r1 | C1-N | N | base | 1 | contada | PASS (cal c1-n-cal-r3) | 180 | 12 | 0 | 0 | 326.741 | 349280acd91d |
| c1-n-base-r2 | C1-N | N | base | 2 | contada | PASS (cal c1-n-cal-r3) | 192 | 11 | 0 | 0 | 306.857 | 5f4d6d66b6c1 |
| c1-n-base-r3 | C1-N | N | base | 3 | contada | PASS (cal c1-n-cal-r3) | 151 | 11 | 0 | 0 | 292.286 | 057893cf3977 |
| c1-p-base-r1 | C1-P | P | base | 1 | contada | FAIL (cal c1-p-cal-r2) | 603 | 259 | 0 | 0 | 5121.923 | ba984ea55a7d |
| c1-p-base-r2 | C1-P | P | base | 2 | contada | FAIL (cal c1-p-cal-r2) | 552 | 221 | 0 | 0 | 1094.444 | 80005991c42a |
| c1-p-base-r3 | C1-P | P | base | 3 | contada | FAIL (cal c1-p-cal-r2) | 634 | 267 | 0 | 0 | 1481.891 | cb1ae99a89f5 |
| c1-p100-base-r0 | C1-P100 | P100 | base | 0 | condicionamiento (r0, descartado) | FAIL | 363 | 51 | 0 | 0 | 760.672 | e4cf4779f1e2 |
| c1-p100-base-r1 | C1-P100 | P100 | base | 1 | contada | FAIL (cal c1-p-cal-r2) | 451 | 247 | 0 | 0 | 745.827 | 2c98b58c8851 |
| c1-p100-base-r2 | C1-P100 | P100 | base | 2 | contada | FAIL (cal c1-p-cal-r2) | 410 | 42 | 0 | 0 | 905.066 | d13ac6d977ac |
| c1-p100-base-r3 | C1-P100 | P100 | base | 3 | contada | FAIL (cal c1-p-cal-r2) | 310 | 63 | 0 | 0 | 554.1 | 3d44514a69ad |
| c1-k-k250-r1 | C1-K | K | k250 | 1 | exploratoria (REPORT) | REPORT (cal c1-p-cal-r2) | 196 | 10 | 0 | 0 | 309.83 | 6ae453d41d5c |

## C1: mediana de las repeticiones contadas (r1..r3)

| Escenario | Fase | Reps | M1 por rep (ms) | M1 mediana (ms) | M6 por rep (ms) | M6 mediana (ms) | M3 max | M4 max |
|---|---|---|---|---|---|---|---|---|
| C1-N | base | r1/r2/r3 | 180/192/151 | 180 | 326.741/306.857/292.286 | 306.857 | 0 | 0 |
| C1-P | base | r1/r2/r3 | 603/552/634 | 603 | 5121.923/1094.444/1481.891 | 1481.891 | 0 | 0 |
| C1-P100 | base | r1/r2/r3 | 451/410/310 | 410 | 745.827/905.066/554.1 | 745.827 | 0 | 0 |

Notas: M6 de C1-N es el p95 de entrada (k6) de cada rep; `C1.M6` en `thresholds.json` = 2 x mediana de esos tres valores (commit 2e23a64). Las filas `r0` y de calibracion no cuentan para ningun veredicto. Las corridas C1-F y C1-K son REPORT (sin veredicto); `c1-f-base-r1` esta anulada (DEVIATIONS 6).

## Lineas de veredicto (verdict.txt, ultima linea de cada corrida)

| Run ID | Linea de veredicto |
|---|---|
| smoke-x-base-r0 | smoke-x-base-r0 \| REPORT \| green \| requests=150 error_ratio=0 p95_ms=13.831 dropped_iterations=0 |
| c1-p-cal-r0 | c1-p-cal-r0 \| INCOMPLETE \| M1=- M2=- M3=0 M4=0 M5=0 M6=- |
| c1-f-base-r1 | c1-f-base-r1 \| REPORT \| |
| c1-p-cal-r1 | c1-p-cal-r1 \| CAL-FAIL \| cpuMax=26.908% (<= 70%) dropped=5 (== 0) requests=2000 (>= planned 2000) |
| c1-p-cal-r2 | c1-p-cal-r2 \| CAL-PASS \| cpuMax=30.962% (<= 70%) dropped=0 (== 0) requests=2000 (>= planned 2000) |
| c1-p-base-r0 | c1-p-base-r0 \| FAIL \| M1=673! M2=296 M3=0 M4=0 M5=0 M6=1375.969 |
| c1-f-base-r2 | c1-f-base-r2 \| REPORT (warm open: cold start not verified, not a cold-start verdict) \| |
| c1-n-cal-r2 | c1-n-cal-r2 \| CAL-PASS \| cpuMax=3.808% (<= 70%) dropped=0 (== 0) requests=1200 (>= planned 1200) |
| c1-n-cal-r3 | c1-n-cal-r3 \| CAL-PASS \| cpuMax=3.006% (<= 70%) dropped=0 (== 0) requests=1200 (>= planned 1200) |
| c1-n-base-r0 | c1-n-base-r0 \| PASS \| M1=151 M2=11 M3=0 M4=0 M5=0 |
| c1-n-base-r1 | c1-n-base-r1 \| PASS \| M1=180 M2=12 M3=0 M4=0 M5=0 |
| c1-n-base-r2 | c1-n-base-r2 \| PASS \| M1=192 M2=11 M3=0 M4=0 M5=0 |
| c1-n-base-r3 | c1-n-base-r3 \| PASS \| M1=151 M2=11 M3=0 M4=0 M5=0 |
| c1-p-base-r1 | c1-p-base-r1 \| FAIL \| M1=603! M2=259 M3=0 M4=0 M5=0 M6=5121.923! |
| c1-p-base-r2 | c1-p-base-r2 \| FAIL \| M1=552! M2=221 M3=0 M4=0 M5=0 M6=1094.444! |
| c1-p-base-r3 | c1-p-base-r3 \| FAIL \| M1=634! M2=267 M3=0 M4=0 M5=0 M6=1481.891! |
| c1-p100-base-r0 | c1-p100-base-r0 \| FAIL \| M1=363! M2=51 M3=0 M4=0 M5=0 M6=760.672! |
| c1-p100-base-r1 | c1-p100-base-r1 \| FAIL \| M1=451! M2=247 M3=0 M4=0 M5=0 M6=745.827! |
| c1-p100-base-r2 | c1-p100-base-r2 \| FAIL \| M1=410! M2=42 M3=0 M4=0 M5=0 M6=905.066! |
| c1-p100-base-r3 | c1-p100-base-r3 \| FAIL \| M1=310! M2=63 M3=0 M4=0 M5=0 M6=554.1 |
| c1-k-k250-r1 | c1-k-k250-r1 \| REPORT \| |
