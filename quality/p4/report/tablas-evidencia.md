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
| c2-a-cal-r0 | C2-A | A | cal | 0 | calibracion | CAL-PASS | n/d | n/d | n/d | n/d | n/d | 8ee753fbaa12 |
| c2-a-base-r0 | C2-A | A | base | 0 | condicionamiento (r0, descartado) | FAIL | n/d | n/d | n/d | n/d | n/d | 9301ee3906ff |
| c2-a-base-r1 | C2-A | A | base | 1 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | b0586ad13274 |
| c2-a-base-r2 | C2-A | A | base | 2 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 72e44e40a92b |
| c2-a-base-r3 | C2-A | A | base | 3 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 4921620d040a |
| c2-b-base-r0 | C2-B | B | base | 0 | condicionamiento (r0, descartado) | FAIL | n/d | n/d | n/d | n/d | n/d | ef065c9c8382 |
| c2-b-base-r1 | C2-B | B | base | 1 | contada | PASS (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | fcc0ce509e5b |
| c2-b-base-r2 | C2-B | B | base | 2 | contada | PASS (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 4952b2bfcc99 |
| c2-b-base-r3 | C2-B | B | base | 3 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | bf1a617d9e99 |
| c2-d-cal-r0 | C2-D | D | cal | 0 | calibracion | CAL-PASS | n/d | n/d | n/d | n/d | n/d | c5835afef190 |
| c1-p-ctl-r1 | C1-P | P | ctl | 1 | contada | FAIL (cal c1-p-cal-r2) | 1301 | 894 | 0 | 0.0005 | 8748.405 | 09eb50a51a95 |
| c1-p-t2-r0 | C1-P | P | t2 | 0 | condicionamiento (r0, descartado) | FAIL | 1273 | 304 | 0 | 0 | 8424.857 | 10ca579459f7 |
| c1-p-t2-r1 | C1-P | P | t2 | 1 | contada | FAIL (cal c1-p-cal-r2) | 1184 | 317 | 0 | 0 | 4346.786 | 0f70568e3cec |
| c1-p-t2-r2 | C1-P | P | t2 | 2 | contada | FAIL (cal c1-p-cal-r2) | 1497 | 325 | 0 | 0 | 6844.744 | fed27c550073 |
| c1-p-t2-r3 | C1-P | P | t2 | 3 | contada | FAIL (cal c1-p-cal-r2) | 1304 | 290 | 0 | 0 | 4728.368 | ebd8826218a0 |
| c1-p100-t2-r1 | C1-P100 | P100 | t2 | 1 | contada | FAIL (cal c1-p-cal-r2) | 614 | 102 | 0 | 0 | 1157.399 | cad31dd92d62 |
| c2-c-base-r0 | C2-C | C | base | 0 | condicionamiento (r0, descartado) | INCOMPLETE | n/d | n/d | n/d | n/d | n/d | ed5eb9512d60 |
| c2-c-base-r1 | C2-C | C | base | 1 | contada | FAIL (cal c2-d-cal-r0) | n/d | n/d | n/d | n/d | n/d | ac5de5a74ca6 |
| c2-c-base-r2 | C2-C | C | base | 2 | contada | FAIL (cal c2-d-cal-r0) | n/d | n/d | n/d | n/d | n/d | 65d6dfeefca9 |
| c2-c-base-r3 | C2-C | C | base | 3 | contada | FAIL (cal c2-d-cal-r0) | n/d | n/d | n/d | n/d | n/d | 217e33424b0b |
| c2-d-base-r1 | C2-D | D | base | 1 | no verificado (1 rep, indicativa) | no verificado (1 rep, indicativa; el job registró FAIL) | n/d | n/d | n/d | n/d | n/d | dce929093900 |
| c2-a-ctl-r1 | C2-A | A | ctl | 1 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 293bef34ab83 |
| c2-a-t1-r0 | C2-A | A | t1 | 0 | condicionamiento (r0, descartado) | FAIL | n/d | n/d | n/d | n/d | n/d | eb4f48e9c0f7 |
| c2-a-t1-r1 | C2-A | A | t1 | 1 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 7f2441419165 |
| c2-a-t1-r2 | C2-A | A | t1 | 2 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 863d0c812fc5 |
| c2-a-t1-r3 | C2-A | A | t1 | 3 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 678f078bf782 |
| c2-a-ctl-r2 | C2-A | A | ctl | 2 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 461c56f800b4 |
| c2-a-t1p-r0 | C2-A | A | t1p | 0 | condicionamiento (r0, descartado) | FAIL | n/d | n/d | n/d | n/d | n/d | 9b38c3a5ce33 |
| c2-a-t1p-r1 | C2-A | A | t1p | 1 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 0eb5dad02998 |
| c2-a-t1p-r2 | C2-A | A | t1p | 2 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | fc79c400bfbc |
| c2-a-t1p-r3 | C2-A | A | t1p | 3 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 79febf105697 |
| c2-b-t1p-r0 | C2-B | B | t1p | 0 | condicionamiento (r0, descartado) | PASS | n/d | n/d | n/d | n/d | n/d | 69d97b84f3c2 |
| c2-b-t1p-r1 | C2-B | B | t1p | 1 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 4a2ea34a8ffa |
| c2-b-t1p-r2 | C2-B | B | t1p | 2 | contada | FAIL (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | d39c5692f2bb |
| c2-b-t1p-r3 | C2-B | B | t1p | 3 | contada | PASS (cal c2-a-cal-r0) | n/d | n/d | n/d | n/d | n/d | 96685ca92046 |
| c5-x-base-r1 | C5-X | X | base | 1 | contada | PASS | n/d | n/d | n/d | n/d | n/d | cb2fc4319af3 |
| c5-x-base-r2 | C5-X | X | base | 2 | contada | INCOMPLETE | n/d | n/d | n/d | n/d | n/d | a2b895d60244 |
| c5-x-base-r3 | C5-X | X | base | 3 | contada | FAIL | n/d | n/d | n/d | n/d | n/d | 0be86d2475cf |

## C1: mediana de las repeticiones contadas (r1..r3)

| Escenario | Fase | Reps | M1 por rep (ms) | M1 mediana (ms) | M6 por rep (ms) | M6 mediana (ms) | M3 max | M4 max |
|---|---|---|---|---|---|---|---|---|
| C1-N | base | r1/r2/r3 | 180/192/151 | 180 | 326.741/306.857/292.286 | 306.857 | 0 | 0 |
| C1-P | base | r1/r2/r3 | 603/552/634 | 603 | 5121.923/1094.444/1481.891 | 1481.891 | 0 | 0 |
| C1-P100 | base | r1/r2/r3 | 451/410/310 | 410 | 745.827/905.066/554.1 | 745.827 | 0 | 0 |
| C1-P | t2 | r1/r2/r3 | 1184/1497/1304 | 1304 | 4346.786/6844.744/4728.368 | 4728.368 | 0 | 0 |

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
| c2-a-cal-r0 | c2-a-cal-r0 \| CAL-PASS \| cpuMax=15.922% (<= 70%) dropped=0 (== 0) requests=2400 (>= planned 2400) |
| c2-a-base-r0 | c2-a-base-r0 \| FAIL \| R1=1! R2=- R3=- R4=0 |
| c2-a-base-r1 | c2-a-base-r1 \| FAIL \| R1=63! R2=12.722 R3=2.102 R4=3! |
| c2-a-base-r2 | c2-a-base-r2 \| FAIL \| R1=60! R2=11.968 R3=2.113 R4=19! |
| c2-a-base-r3 | c2-a-base-r3 \| FAIL \| R1=65! R2=12.774 R3=2.107 R4=3! |
| c2-b-base-r0 | c2-b-base-r0 \| FAIL \| R1=44! R2=15.649 R3=2.099 R4=5! |
| c2-b-base-r1 | c2-b-base-r1 \| PASS \| R1=0 R2=9.991 R3=0.378 R4=0 |
| c2-b-base-r2 | c2-b-base-r2 \| PASS \| R1=0 R2=9.989 R3=0.258 R4=0 |
| c2-b-base-r3 | c2-b-base-r3 \| FAIL \| R1=49! R2=17.468 R3=2.099 R4=2! |
| c2-d-cal-r0 | c2-d-cal-r0 \| CAL-PASS \| cpuMax=19.048% (<= 70%) dropped=0 (== 0) requests=6971 (>= planned 4800) |
| c1-p-ctl-r1 | c1-p-ctl-r1 \| FAIL \| M1=1301! M2=894 M3=0 M4=0.001! M5=0 M6=8748.405! |
| c1-p-t2-r0 | c1-p-t2-r0 \| FAIL \| M1=1273! M2=304 M3=0 M4=0 M5=0 M6=8424.857! |
| c1-p-t2-r1 | c1-p-t2-r1 \| FAIL \| M1=1184! M2=317 M3=0 M4=0 M5=0 M6=4346.786! |
| c1-p-t2-r2 | c1-p-t2-r2 \| FAIL \| M1=1497! M2=325 M3=0 M4=0 M5=0 M6=6844.744! |
| c1-p-t2-r3 | c1-p-t2-r3 \| FAIL \| M1=1304! M2=290 M3=0 M4=0 M5=0 M6=4728.368! |
| c1-p100-t2-r1 | c1-p100-t2-r1 \| FAIL \| M1=614! M2=102 M3=0 M4=0 M5=0 M6=1157.399! |
| c2-c-base-r0 | c2-c-base-r0 \| INCOMPLETE \| R1=0 R2=- R3=- R4=0 |
| c2-c-base-r1 | c2-c-base-r1 \| FAIL \| R1=1! R2=- R3=- R4=0 |
| c2-c-base-r2 | c2-c-base-r2 \| FAIL \| R1=1037! R2=- R3=- R4=3! |
| c2-c-base-r3 | c2-c-base-r3 \| FAIL \| R1=465! R2=- R3=- R4=0 |
| c2-d-base-r1 | c2-d-base-r1 \| FAIL \| R1=1281! R2=- R3=- R4=2! R5=- R6=- (no verificado: 1 rep, indicativa) |
| c2-a-ctl-r1 | c2-a-ctl-r1 \| FAIL \| R1=59! R2=11.007 R3=2.269 R4=17! |
| c2-a-t1-r0 | c2-a-t1-r0 \| FAIL \| R1=67! R2=11.499 R3=2.207 R4=26! |
| c2-a-t1-r1 | c2-a-t1-r1 \| FAIL \| R1=63! R2=10.993 R3=2.317 R4=22! |
| c2-a-t1-r2 | c2-a-t1-r2 \| FAIL \| R1=72! R2=12.73 R3=2.277 R4=29! |
| c2-a-t1-r3 | c2-a-t1-r3 \| FAIL \| R1=61! R2=10.796 R3=2.208 R4=19! |
| c2-a-ctl-r2 | c2-a-ctl-r2 \| FAIL \| R1=65! R2=12.628 R3=2.195 R4=4! |
| c2-a-t1p-r0 | c2-a-t1p-r0 \| FAIL \| R1=2! R2=11.599 R3=2.216 R4=0 |
| c2-a-t1p-r1 | c2-a-t1p-r1 \| FAIL \| R1=4! R2=10.8 R3=2.182 R4=1! |
| c2-a-t1p-r2 | c2-a-t1p-r2 \| FAIL \| R1=4! R2=10.785 R3=2.161 R4=1! |
| c2-a-t1p-r3 | c2-a-t1p-r3 \| FAIL \| R1=5! R2=10.795 R3=2.282 R4=1! |
| c2-b-t1p-r0 | c2-b-t1p-r0 \| PASS \| R1=0 R2=9.907 R3=0.316 R4=0 |
| c2-b-t1p-r1 | c2-b-t1p-r1 \| FAIL \| R1=2! R2=15.376 R3=2.201 R4=1! |
| c2-b-t1p-r2 | c2-b-t1p-r2 \| FAIL \| R1=2! R2=15.311 R3=2.271 R4=1! |
| c2-b-t1p-r3 | c2-b-t1p-r3 \| PASS \| R1=0 R2=9.987 R3=0.492 R4=0 |
| c5-x-base-r1 | c5-x-base-r1 \| PASS \| D1=0 D2=1.064 D3=23 D4=- |
| c5-x-base-r2 | c5-x-base-r2 \| INCOMPLETE \| D1=- D2=- D3=11 D4=- |
| c5-x-base-r3 | c5-x-base-r3 \| FAIL \| D1=2! D2=1.115 D3=19 D4=- |
## Amenazas a la validez registradas

`c2-a-cal-r0` y `c2-d-cal-r0` cubren la calibración de A/B y C/D; `c1-n-cal-r2` quedó anulada por un escaneo ZAP solapado (se repitió como `c1-n-cal-r3`); `c1-p-cal-r1` falló por el arranque del calentamiento (corregido, `c1-p-cal-r2` pasa); `c1-f-base-r1` se anuló (DEVIATIONS 6).
