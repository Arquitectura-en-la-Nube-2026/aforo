# P4 evidence index

One row per run, appended by `make p4-run` (README §4). Committed in batches with `make p4-commit-evidence`.
Columns: run id · scenario-variant · verdict (with INCONCLUSIVE cause) · git SHA · `thresholds.json` SHA-256 · job execution · start (UTC).

| run-id | scenario | verdict | git SHA | thresholds SHA | job execution | time |
|---|---|---|---|---|---|---|
| smoke-x-base-r0 | SMOKE-x | REPORT | b951c277a8a4 | aa30a5d90451 | aforo-p4-runner-whfmw | 2026-12-17T05:01:21.472Z |
| c1-p-cal-r0 | C1-P | INCOMPLETE | fcd0aeb4d048 | aa30a5d90451 | aforo-p4-runner-2zd2z | 2026-12-17T13:53:43.185Z |
| c1-f-base-r1 | C1-F | REPORT | c21a525057db | aa30a5d90451 | aforo-p4-runner-pzmpg | 2026-12-17T14:01:36.684Z |
| c1-p-cal-r1 | C1-P | CAL-FAIL | 645dd4a4018e | aa30a5d90451 | aforo-p4-runner-25d2m | 2026-12-17T19:16:58.318Z |
| c1-p-cal-r2 | C1-P | CAL-PASS | b4122d0f79e9 | aa30a5d90451 | aforo-p4-runner-l2jmt | 2026-12-17T19:29:51.785Z |
| c1-p-base-r0 | C1-P | FAIL | 3359f76ed450 | aa30a5d90451 | aforo-p4-runner-7rlcg | 2026-12-17T19:38:54.160Z |
| c1-f-base-r2 | C1-F | REPORT (warm open; cal c1-p-cal-r2) | e336a7dc4a33 | aa30a5d90451 | aforo-p4-runner-js7z2 | 2026-12-17T19:54:21.025Z |
| c1-n-cal-r2 | C1-N | CAL-PASS | 9dfbafa0d85a | aa30a5d90451 | aforo-p4-runner-9srxv | 2026-12-17T20:04:58.302Z |
| c1-n-cal-r3 | C1-N | CAL-PASS | b5255cafdd36 | aa30a5d90451 | aforo-p4-runner-px2s8 | 2026-12-17T23:25:21.777Z |
| c1-n-base-r0 | C1-N | PASS | b4555784e20d | aa30a5d90451 | aforo-p4-runner-54r7t | 2026-12-17T23:34:03.010Z |
| c1-n-base-r1 | C1-N | PASS (cal c1-n-cal-r3) | 349280acd91d | aa30a5d90451 | aforo-p4-runner-hh6cs | 2026-12-17T23:43:29.636Z |
| c1-n-base-r2 | C1-N | PASS (cal c1-n-cal-r3) | 5f4d6d66b6c1 | aa30a5d90451 | aforo-p4-runner-lnwgr | 2026-12-17T23:53:57.190Z |
| c1-n-base-r3 | C1-N | PASS (cal c1-n-cal-r3) | 057893cf3977 | aa30a5d90451 | aforo-p4-runner-qhzlj | 2026-12-18T00:03:51.800Z |
| c1-p-base-r1 | C1-P | FAIL (cal c1-p-cal-r2) | ba984ea55a7d | 3f0ec3882477 | aforo-p4-runner-4v7r6 | 2026-12-18T00:15:11.283Z |
| c1-p-base-r2 | C1-P | FAIL (cal c1-p-cal-r2) | 80005991c42a | 3f0ec3882477 | aforo-p4-runner-5mvs8 | 2026-12-18T00:27:45.092Z |
| c1-p-base-r3 | C1-P | FAIL (cal c1-p-cal-r2) | cb1ae99a89f5 | 3f0ec3882477 | aforo-p4-runner-lq959 | 2026-12-18T00:37:13.740Z |
| c1-p100-base-r0 | C1-P100 | FAIL | e4cf4779f1e2 | 3f0ec3882477 | aforo-p4-runner-22hp4 | 2026-12-18T00:46:50.044Z |
| c1-p100-base-r1 | C1-P100 | FAIL (cal c1-p-cal-r2) | 2c98b58c8851 | 3f0ec3882477 | aforo-p4-runner-vlcpv | 2026-12-18T00:57:49.871Z |
| c1-p100-base-r2 | C1-P100 | FAIL (cal c1-p-cal-r2) | d13ac6d977ac | 3f0ec3882477 | aforo-p4-runner-z972g | 2026-12-18T01:06:41.544Z |
| c1-p100-base-r3 | C1-P100 | FAIL (cal c1-p-cal-r2) | 3d44514a69ad | 3f0ec3882477 | aforo-p4-runner-txrjs | 2026-12-18T01:16:27.309Z |
| c1-k-k250-r1 | C1-K | REPORT (cal c1-p-cal-r2) | 6ae453d41d5c | 3f0ec3882477 | aforo-p4-runner-zthmn | 2026-12-18T01:28:11.824Z |
| c2-a-cal-r0 | C2-A | CAL-PASS | 8ee753fbaa12 | 3f0ec3882477 | aforo-p4-runner-k2znj | 2026-12-18T03:50:13.954Z |
| c2-a-base-r0 | C2-A | FAIL | 9301ee3906ff | 3f0ec3882477 | aforo-p4-runner-xwgmd | 2026-12-18T03:59:41.772Z |
| c2-a-base-r1 | C2-A | FAIL (cal c2-a-cal-r0) | b0586ad13274 | 3f0ec3882477 | aforo-p4-runner-ntqrc | 2026-12-18T04:11:53.016Z |
| c2-a-base-r2 | C2-A | FAIL (cal c2-a-cal-r0) | 72e44e40a92b | 3f0ec3882477 | aforo-p4-runner-5l48m | 2026-12-18T04:22:08.709Z |
| c2-a-base-r3 | C2-A | FAIL (cal c2-a-cal-r0) | 4921620d040a | 3f0ec3882477 | aforo-p4-runner-b2x8j | 2026-12-18T04:57:12.554Z |
| c2-b-base-r0 | C2-B | FAIL | ef065c9c8382 | 3f0ec3882477 | aforo-p4-runner-hnfcl | 2026-12-18T05:05:58.595Z |
| c2-b-base-r1 | C2-B | PASS (cal c2-a-cal-r0) | fcc0ce509e5b | 3f0ec3882477 | aforo-p4-runner-d9sfm | 2026-12-18T05:17:12.835Z |
| c2-b-base-r2 | C2-B | PASS (cal c2-a-cal-r0) | 4952b2bfcc99 | 3f0ec3882477 | aforo-p4-runner-k8rhc | 2026-12-18T05:28:43.047Z |
| c2-b-base-r3 | C2-B | FAIL (cal c2-a-cal-r0) | bf1a617d9e99 | 3f0ec3882477 | aforo-p4-runner-sqvqv | 2026-12-18T05:39:01.035Z |
| c2-d-cal-r0 | C2-D | CAL-PASS | c5835afef190 | 3f0ec3882477 | aforo-p4-runner-pl2kt | 2026-12-18T05:52:17.640Z |
| c1-p-ctl-r1 | C1-P | FAIL (cal c1-p-cal-r2) | 09eb50a51a95 | 3f0ec3882477 | aforo-p4-runner-ndt89 | 2026-12-18T11:23:27.442Z |
| c1-p-t2-r0 | C1-P | FAIL | 10ca579459f7 | 3f0ec3882477 | aforo-p4-runner-92kgr | 2026-12-18T11:35:10.216Z |
| c1-p-t2-r1 | C1-P | FAIL (cal c1-p-cal-r2) | 0f70568e3cec | 3f0ec3882477 | aforo-p4-runner-s572m | 2026-12-18T11:41:59.512Z |
| c1-p-t2-r2 | C1-P | FAIL (cal c1-p-cal-r2) | fed27c550073 | 3f0ec3882477 | aforo-p4-runner-8rcrq | 2026-12-18T11:51:53.655Z |
| c1-p-t2-r3 | C1-P | FAIL (cal c1-p-cal-r2) | ebd8826218a0 | 3f0ec3882477 | aforo-p4-runner-tmf6m | 2026-12-18T12:02:45.701Z |
| c1-p100-t2-r1 | C1-P100 | FAIL (cal c1-p-cal-r2) | cad31dd92d62 | 3f0ec3882477 | aforo-p4-runner-25pn6 | 2026-12-18T12:12:43.655Z |
| c2-c-base-r0 | C2-C | INCOMPLETE | ed5eb9512d60 | 3f0ec3882477 | aforo-p4-runner-4l7n8 | 2026-12-18T12:27:05.627Z |
| c2-c-base-r1 | C2-C | FAIL (cal c2-d-cal-r0) | ac5de5a74ca6 | 3f0ec3882477 | aforo-p4-runner-5hrt9 | 2026-12-18T13:09:11.303Z |
| c2-c-base-r2 | C2-C | FAIL (cal c2-d-cal-r0) | 65d6dfeefca9 | 3f0ec3882477 | aforo-p4-runner-swkvb | 2026-12-18T13:21:06.776Z |
| c2-c-base-r3 | C2-C | FAIL (cal c2-d-cal-r0) | 217e33424b0b | 3f0ec3882477 | aforo-p4-runner-rwmlf | 2026-12-18T13:33:37.312Z |
| c2-d-base-r1 | C2-D | FAIL (cal c2-d-cal-r0) | dce929093900 | 3f0ec3882477 | aforo-p4-runner-9lw9b | 2026-12-18T13:45:05.388Z |
| c2-a-ctl-r1 | C2-A | FAIL (cal c2-a-cal-r0) | 293bef34ab83 | 3f0ec3882477 | aforo-p4-runner-pvnmv | 2026-12-18T14:03:58.948Z |
| c2-a-t1-r0 | C2-A | FAIL | eb4f48e9c0f7 | 3f0ec3882477 | aforo-p4-runner-clgpq | 2026-12-18T14:17:41.081Z |
| c2-a-t1-r1 | C2-A | FAIL (cal c2-a-cal-r0) | 7f2441419165 | 3f0ec3882477 | aforo-p4-runner-j8djj | 2026-12-18T14:26:14.187Z |
| c2-a-t1-r2 | C2-A | FAIL (cal c2-a-cal-r0) | 863d0c812fc5 | 3f0ec3882477 | aforo-p4-runner-scn8p | 2026-12-18T14:38:02.620Z |
| c2-a-t1-r3 | C2-A | FAIL (cal c2-a-cal-r0) | 678f078bf782 | 3f0ec3882477 | aforo-p4-runner-5v9f9 | 2026-12-18T14:49:35.151Z |
| c2-a-ctl-r2 | C2-A | FAIL (cal c2-a-cal-r0) | 461c56f800b4 | 3f0ec3882477 | aforo-p4-runner-nnnz4 | 2026-12-18T15:14:16.912Z |
| c2-a-t1p-r0 | C2-A | FAIL | 9b38c3a5ce33 | 3f0ec3882477 | aforo-p4-runner-qbslc | 2026-12-18T15:31:00.289Z |
| c2-a-t1p-r1 | C2-A | FAIL (cal c2-a-cal-r0) | 0eb5dad02998 | 3f0ec3882477 | aforo-p4-runner-rl4qt | 2026-12-18T15:39:28.465Z |
| c2-a-t1p-r2 | C2-A | FAIL (cal c2-a-cal-r0) | fc79c400bfbc | 3f0ec3882477 | aforo-p4-runner-lp78f | 2026-12-18T15:51:19.425Z |
| c2-a-t1p-r3 | C2-A | FAIL (cal c2-a-cal-r0) | 79febf105697 | 3f0ec3882477 | aforo-p4-runner-5hwlr | 2026-12-18T16:02:46.090Z |
| c2-b-t1p-r0 | C2-B | PASS | 69d97b84f3c2 | 3f0ec3882477 | aforo-p4-runner-whn5k | 2026-12-18T16:13:44.923Z |
| c2-b-t1p-r1 | C2-B | FAIL (cal c2-a-cal-r0) | 4a2ea34a8ffa | 3f0ec3882477 | aforo-p4-runner-krhh2 | 2026-12-18T16:25:05.596Z |
| c2-b-t1p-r2 | C2-B | FAIL (cal c2-a-cal-r0) | d39c5692f2bb | 3f0ec3882477 | aforo-p4-runner-9z2hk | 2026-12-18T16:36:02.705Z |
| c2-b-t1p-r3 | C2-B | PASS (cal c2-a-cal-r0) | 96685ca92046 | 3f0ec3882477 | aforo-p4-runner-qt8fb | 2026-12-18T16:47:32.876Z |
| c5-x-base-r1 | C5-X | PASS | cb2fc4319af3 | 3f0ec3882477 | aforo-p4-runner-k56n6 | 2026-12-18T17:07:44.954Z |
| c5-x-base-r2 | C5-X | INCOMPLETE | a2b895d60244 | 3f0ec3882477 | aforo-p4-runner-k9jlc | 2026-12-18T17:34:32.070Z |
| c5-x-base-r3 | C5-X | FAIL | 0be86d2475cf | 3f0ec3882477 | aforo-p4-runner-hpxzf | 2026-12-18T17:59:44.042Z |
| c5-x-base-r4 | C5-X | PASS | 2cfc1767574d | 3f0ec3882477 | aforo-p4-runner-gdn8n | 2026-12-18T19:46:35.622Z |
| c5-x-base-r5 | C5-X | PASS | 78afbe7c064b | 3f0ec3882477 | aforo-p4-runner-mdvv6 | 2026-12-18T20:14:28.168Z |
| c5-x-base-r6 | C5-X | PASS | ea6e528eb4c2 | 3f0ec3882477 | aforo-p4-runner-ts46r | 2026-12-18T20:41:16.557Z |
| c3-gate-base-r0 | C3-GATE | REPORT | 6537452b3ef8 | 3f0ec3882477 | aforo-p4-runner-c3-d47mh | 2026-12-18T21:08:46.726Z |
| c3-base-cal-r0 | C3-BASE | CAL-PASS | 10875e3f4b2b | 3f0ec3882477 | aforo-p4-runner-c3-xl9jz | 2026-12-18T21:22:42.770Z |
| c3-base-base-r1 | C3-BASE | INCONCLUSIVE (C3 cool-down not verified; cal c3-base-cal-r0) | 65ec2158ecf2 | 3f0ec3882477 | aforo-p4-runner-c3-mmxbl | 2026-12-18T22:04:51.748Z |
| c3-base-base-r2 | C3-BASE | INCONCLUSIVE (C3 cool-down not verified; cal c3-base-cal-r0) | c3210d649a18 | 3f0ec3882477 | aforo-p4-runner-c3-6twx6 | 2026-12-18T22:33:48.872Z |
| c3-base-base-r3 | C3-BASE | FAIL (cal c3-base-cal-r0) | 625d82ac7225 | 3f0ec3882477 | aforo-p4-runner-c3-45lps | 2026-12-18T23:08:55.175Z |
| c3-base-base-r1-x2 | C3-BASE | FAIL | bf63aa53bd08 | 3f0ec3882477 | aforo-p4-runner-c3-x74vf | 2026-12-18T23:43:09.827Z |
| c3-base-base-r2-x2 | C3-BASE | FAIL | 3f912f84f52c | 3f0ec3882477 | aforo-p4-runner-c3-skbr4 | 2026-12-19T00:15:39.009Z |
| c4-ac3-base-r1 | C4-AC3 | PASS | a643e78f1719 | 3f0ec3882477 | aforo-p4-runner-gnh7p | 2026-12-19T00:35:00.112Z |
| c4-ac4a-base-r1 | C4-AC4a | PASS | 5d1312160eba | 3f0ec3882477 | aforo-p4-runner-7wd97 | 2026-12-19T00:39:53.990Z |
| c4-ac4c-base-r1 | C4-AC4c | PASS | f8381187eb5e | 3f0ec3882477 | aforo-p4-runner-zllpm | 2026-12-19T00:43:23.733Z |
| c4-ac6a-base-r1 | C4-AC6a | INCOMPLETE | 51570628d054 | 3f0ec3882477 | - | 2026-12-19T00:47:20.174Z |
