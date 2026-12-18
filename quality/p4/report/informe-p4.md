# Informe P4: verificación de calidad a nivel de sistema (Aforo, Equipo E)

> **Estado (viernes 18-dic, ~19:00).** C1 y C2 (A, B, C, D) con primeros veredictos y reverificación de tácticas (T(C1), T1, T1') completa; C6 con veredicto de diseño y reverificación; C5 con reps r1 a r3 reportadas (no forman veredicto) y veredicto **PENDIENTE (r4–r6 en curso)**; C3, C4, trade-offs combinados y regresión de P3 **PENDIENTES — se completan al terminar la corrida**. Los IDs de corrida, de medida y los identificadores de código se mantienen tal cual. Todas las cifras salen de `quality/p4/evidence/<run-id>/{metrics.json,verdict.txt}`; las tablas completas (generadas por `gen-tables.mjs`) están en [`tablas-evidencia.md`](tablas-evidencia.md).

## 1. Equipo

Equipo E: David Julián Guzmán Cárdenas, Cristian Daniel Montañez Pineda, Daniel Felipe Soracipa, Juan Esteban Cárdenas Huertas, Juan José Medina y Sergio Alejandro Ruiz Hurtado.

## 2. Sistema de software

**Aforo** es una plataforma de venta de entradas. La versión bajo prueba implementa un camino feliz de compra (login, catálogo, sala de espera, reserva, pago simulado, orden pagada) desplegado en GCP (`aforo-teamf`, `southamerica-east1`): cinco servicios NestJS (gateway, catalog, queue, orders, inventory) y una app Next.js en Cloud Run; dos funciones (`prewarmer`, `dlq-monitor`) y un mock de pasarela de pago con inyección de fallos; Pub/Sub, Cloud Tasks, Cloud Scheduler, Cloud SQL (PostgreSQL) y Memorystore Redis (solo en ventanas de prueba). Ningún servicio lee la base de otro y los eventos salen por outbox transaccional.

- **Repositorio:** https://github.com/Arquitectura-en-la-Nube-2026/aforo
- **Versión bajo prueba:** etiqueta `v1.0.0-p4-base` (`dd8343b`, sobre `main`) para los primeros veredictos del jueves 17-dic, más las tres tácticas fusionadas en `main` el viernes 18-dic (PR #78 inventory `T_C1`, `64f63c0`; PR #79 orders `DEADLINE_PROPAGATION`, `dd84c70`; PR #80 infra `t_c1`, `66f80d3`). Todas llegan apagadas por defecto (comportamiento idéntico a la base). Imágenes inmutables desplegadas por digest; `env.json` de cada corrida registra los digests servidos.
- **Umbrales:** `quality/p4/thresholds.json`, etiqueta `p4-thresholds` (`f0f861f`) antes de la primera corrida medida; única excepción pactada: `C1.M6.value` (commit `2e23a64`), fijado tras C1-N y antes de C1-P. SHA-256 vigente `3f0ec388…`.

Configuración medida en `dev` (de `env.json`, p. ej. `c1-p-base-r1`): gateway concurrencia 80, máx. 3 instancias; orders máx. 1 instancia (breaker en memoria, ADR-0005); inventory máx. 3 instancias con `DB_POOL_MAX=2` por instancia; Cloud SQL `db-f1-micro` con `max_connections=25`; generador k6 0.55.0 en Cloud Run Job `aforo-p4-runner` (CPU <= 70 % exigida). Limitaciones deliberadas del prototipo: el pase de cola se reenvía pero no se verifica (D-07), el login es simulado (D-06) y, por el scheduler de housekeeping (ADR-0002), ningún servicio llega a cero instancias.

## 3. Escenarios de atributos de calidad

Seis escenarios, un atributo cada uno, umbrales congelados antes de medir; cada umbral lleva su fuente (`REPO`, `THEORY`, `MEASURED` o `ASSUMPTION`; las cifras que son suposición se marcan `[ASSUMPTION]`).

| ID | Atributo | Estímulo | Medida principal (umbral, fuente) | Táctica prevista si falla |
|---|---|---|---|---|
| C1 | Desempeño / escalabilidad de la reserva en la apertura | `POST /api/v1/orders` en pulsos de 500 llegadas cada 5 s sobre 2.000 asientos | M1 p95 de inventory (201) <= 300 ms [REPO E-02]; M3 sobreventa = 0; M4 errores de pool = 0 | aumentar recursos según diagnóstico |
| C2 | Fiabilidad ante fallos reales bajo carga | FLT-01 bloqueo de fila 5 s (A), FLT-02 terminación de backends (B), FLT-03 reemplazo de revisión de orders (C), FLT-04 timeout del PSP (D) | R1 huérfanos = 0; R2 recuperación <= 60 s [REPO E-03]; R3 máx. por request <= 5,0 s [ASSUMPTION]; R4 consistencia; R5/R6 breaker y doble cobro (D) | T1 propagación de deadline + fail fast |
| C3 | Escalabilidad / elasticidad de la sala de espera | carga + búsqueda de límite | S1 join p95 <= 2 s [REPO E-01]; S2 5xx = 0; S3 forma de degradación | T4 aumentar recursos (config) |
| C4 | Seguridad ante comportamiento desconocido | explotación de debilidades + SAST/SCA/DAST | X1 exploits/intentos = 0/20 por caso de abuso | táctica fijada por caso de abuso |
| C5 | Desplegabilidad bajo carga | cambio de versión bajo carga | D1 requests fallidos en rollout y rollback = 0 [D-19] | warm-before-shift + cambio gradual |
| C6 | Integrabilidad de un nuevo consumidor de `OrderPaid` | prueba de cambio | I1 líneas cambiadas fuera del elemento nuevo = 0 | intermediario (`@aforo/common/envelope`) |

**Regla de veredicto de C1:** PASS si y solo si M1 <= 300 ms (mediana de r1..r3), M3 = 0 y M4 = 0 (en cada rep). M6 (p95 de entrada medido por k6) <= 2 x la mediana del p95 de C1-N = 613,714 ms es secundaria y no entra al veredicto. **Reglas de C2:** el veredicto de A..D es el agregado de las reps; R1 y R4 se exigen en cada rep, R2 y R3 por mediana.

## 4. Diseño de pruebas

- **Variantes de C1:** N nominal (20 it/s), P pulsada (4 pulsos de 500; veredicto principal), P100 igual con 100 asientos (M3 confirmatoria), K búsqueda de la rodilla (exploratoria), F apertura "warm open" (reporte), R recuperación (reporte).
- **Reps:** por variante, una calibración, una corrida de condicionamiento `r0` (se conserva y se descarta) y tres reps contadas `r1..r3`; veredicto por **mediana**; las medidas de integridad (M3, M4, huérfanos, consistencia) se exigen en **cada** rep. Un evento nuevo por corrida (`p4-<run-id>`), con precheck del oráculo (0 bloqueos, 0 reservas ACTIVE) y espera de independencia entre reps (~8-10 min por el TTL de 480 s; DEVIATIONS 10.9).
- **Calibración:** `CAL-PASS` exige CPU del generador <= 70 %, 0 iteraciones descartadas y llegadas = planificadas, juzgado solo por esa regla (DEVIATIONS 10.5). **INCONCLUSIVE** solo por CPU > 70 %, calibración fallida, precheck fallido o digests/config distintos de `env.json`.
- **Reverificación de tácticas:** control del mismo día con todos los flags apagados, mismas reps y umbrales que la base; el veredicto se emite contra ese control.
- **Instrumentación:** k6 con llegadas abiertas (`series.ndjson`); log de aplicación de inventory unido por ID de correlación (la población de C2, `pr`/`pa`/`pi`, viaja codificada en el UUID v4, DEVIATIONS 11.1); muestras de `pg_stat_activity` cada 1 s (`activity.ndjson`); monitoreo de Cloud Run; oráculo SQL (sobreventa, huérfanos, consistencia, journal del PSP). Definiciones de medida registradas antes de la primera corrida contada (DEVIATIONS 8 y 10): M1 y M2 son el p95 de `latencyMs` de inventory para 201 y 409; M4 = (llegadas - 201 - 409 legítimos) / llegadas.
- **Entorno:** `dev` único encendido solo en ventanas (jueves 06:00-20:45 corridas base; viernes 05:45-13:45 tácticas) y apagado con `make p4-down`; un solo operador contra GCP. Un umbral nunca se cambia ni un oráculo se relaja tras ver un resultado.
- **Cobertura mínima válida** adoptada el jueves 08:15 (DEVIATIONS 2): C1-K con un nivel exploratorio, C1-R no ejecutada, C2-D de una sola rep indicativa.

## 5. Implementación y ejecución

### 5.1 Herramientas y comandos

Un Cloud Run Job (`aforo-p4-runner`, k6 0.55.0 y extractores Node) ejecuta todo; el operador lanza cada corrida y exporta la evidencia a `quality/p4/evidence/<run-id>/` con `run.json`, `env.json`, `metrics.json`, `verdict.txt` y datos crudos (índice en `evidence/INDEX.md`).

| Acción | Comando |
|---|---|
| Entorno y verificación | `make p4-up`, `make p4-check`, `make p4-down` |
| Corrida (por variante y rep) | `make p4-run` (scenario, variant, phase, rep; el ID de corrida es `<escenario>-<variante>-<fase>-r<n>`) |
| Fases | `cal` calibración, `base` base, `ctl` control de táctica, `t2` táctica T(C1) de C1, `t1` táctica T1 de C2 |
| Flags de táctica | `make apply T_C1=true` (inventory `T_C1=on`, `DB_POOL_MAX=6`, `max_instances=1`); `make p4-flag SERVICE=orders NAME=DEADLINE_PROPAGATION VALUE=on` |
| Fallos de C2 | A: `holdRowLock` 5 s; B: `terminateBackends` (inventory, orders); C: `make apply` dirigido a `module.orders` (reemplazo + restauración de revisión); D: `make fault MODE=timeout` y luego `MODE=none` |
| Marcas del operador | `make p4-mark` (`fault_start`, `fault_end` en `timeline.csv`); marcas de plataforma por revisión |
| Tablas del informe | `node quality/p4/report/gen-tables.mjs` |

### 5.2 C1: reserva en la apertura (jueves 17-dic, base)

| Variante | Veredicto | M1 mediana (ms) | M1 r1 / r2 / r3 | M3 | M4 | M6 mediana (ms) | Corridas |
|---|---|---|---|---|---|---|---|
| N nominal | **PASS** | 180 (<= 300) | 180 / 192 / 151 | 0 | 0 | 306,857 | `c1-n-base-r1..r3` (r0 descartada) |
| P pulsada | **FAIL** | 603 (<= 300) | 603 / 552 / 634 | 0 | 0 | 1.481,891 (<= 613,714 FAIL) | `c1-p-base-r1..r3` |
| P100 | **FAIL** | 410 (<= 300) | 451 / 410 / 310 | 0 | 0 | 745,827 (FAIL) | `c1-p100-base-r1..r3` |
| K250 | REPORT | 196 (p95) | una corrida | 0 | 0 | 309,83 | `c1-k-k250-r1` |
| F "warm open" | REPORT | 704 (p95) | una corrida válida | 0 | 0,001 | 1.718,193 | `c1-f-base-r2` |

- **Integridad:** M3 = 0 y M4 = 0 en todas las reps contadas, incluida la de 100 asientos: el sistema es correcto bajo carga pero no cumple la latencia en pulsos de 500.
- **Rodilla:** M1 pasa de 180 ms (N) a 196 ms (K250) y salta a 603 ms con pulsos de 500; la rodilla está entre 250 y 500 llegadas por pulso (un solo nivel de K).
- **M2 (409):** 11-12 ms en N, 221-267 ms en P, 42-247 ms en P100: las respuestas baratas se encarecen bajo ráfaga, señal de espera previa a la lógica de negocio.
- **C1-F** (`c1-f-base-r2`) tuvo 2 respuestas 500 de inventory en 2.000 llegadas (M4 = 0,001); es una apertura con instancias calientes, no un veredicto de arranque en frío.
- **Diagnóstico (decisión C-24, solo con evidencia):** la latencia de inventory incluye la transacción más el `createTask` síncrono de Cloud Tasks (programación de expiración) tras el commit; el camino 409 no lo tiene. En N, 201 es 180-192 ms y 409 es 11 ms, de modo que ~170 ms de un 201 no son base de datos. En P inventory nunca escaló (1 instancia, ~80 peticiones concurrentes = concurrencia del contenedor) y usó como máximo 2 conexiones de BD; las esperas de BD son casi todas `idle in transaction / ClientRead`, sin saturación de CPU ni de bloqueos en Cloud SQL. El recurso saturado es la ruta crítica de la instancia: (1) cola para el pool de 2 conexiones (p95 de 409 de 11 a 221 ms) y (2) `createTask` síncrono bajo ráfaga de ~80 llamadas (~350 ms extra); (2) es el término mayor, aunque no se puede separar la latencia de la API de Cloud Tasks de la sobrecarga local de TLS/CPU sin una corrida adicional.

### 5.3 C2: fiabilidad ante fallos (jueves noche y viernes)

| Variante | Veredicto | R1 por rep (huérfanos) | R2 mediana (s) | R3 mediana (s) | R4 por rep | Corridas |
|---|---|---|---|---|---|---|
| A (FLT-01, bloqueo de fila 5 s) | **FAIL** | 63 / 60 / 65 | 12,722 (<= 60) | 2,107 (<= 5) | 3 / 19 / 3 | `c2-a-base-r1..r3` (r0 descartada) |
| B (FLT-02, terminación de backends) | **FAIL** (2 PASS + 1 FAIL) | 0 / 0 / 49 | 9,991 | 0,378 | 0 / 0 / 2 | `c2-b-base-r1..r3` (r0 FAIL: R1 = 44, R4 = 5) |
| C (FLT-03, reemplazo de revisión de orders) | **FAIL** x3 | 1 / 1.037 / 465 | no medible | no medible | 0 / 3 / 0 | `c2-c-base-r1..r3` (r0 INCOMPLETE) |
| D (FLT-04, timeout del PSP; 1 rep) | **no verificado** | 1.281 (informativo) | no medible | no medible | 2 (informativo) | `c2-d-base-r1` |

- **A:** R1 y R4 se violan en todas las reps; R2 y R3 pasan. R3 ≈ 2,1 s coincide con el timeout de respuesta orders -> inventory (2,0 s): durante el bloqueo de 5 s las reservas de orders mueren por timeout mientras inventory sigue procesándolas (ver DEF-06). R4 son 409 `ACTIVE_RESERVATION_EXISTS` en reintentos de la propia población. Control con flags apagados el viernes (`c2-a-ctl-r1`): FAIL, R1 = 59, R2 = 11,007 s, R3 = 2,269 s, R4 = 17, consistente con la base.
- **B y su inestabilidad.** B pasó en r1 y r2 y falló en r3, y la diferencia observable es el estado del pool de orders en el instante de la terminación. Las tres reps terminan 4 de 4 backends candidatos en ~12 ms y la petición en vuelo es la misma (3-4 en cada caso, `measureToFaultS` 18,0 / 15,2 / 18,7 s), por lo que ni el instante relativo ni el número de peticiones explican la diferencia. En r3 `activity.ndjson` muestra 2 conexiones de orders `active` justo antes de la terminación (en r1 una y en r2 ninguna), 105 respuestas 500 solo de orders (ninguna error de inventory), un R3 de 2,099 s (el `connectionTimeoutMillis` de 2,0 s del pool de orders) y un R2 de 17,5 s frente a ~10 s: la recuperación del pool es una carrera sensible al estado de las conexiones, no un comportamiento determinista. Con tres reps (y r0 también FAIL) la probabilidad de FAIL de B no se puede estimar; el veredicto del agregado es FAIL por la regla "cualquier rep violada".
- **C:** R1 en r1 es 1 (un único 500 con reserva creada, 2.541 ms); en r2 y r3 la latencia de inventory sube a 7-9 s (p50) justo después de que la nueva revisión recibe el 100 % del tráfico y orders responde 500 tras su timeout de 2,0 s con la reserva ya creada: R1 = 1.037 y 465 y R4 = 3 en r2. **R2 y R3 no son medibles** porque reemplazo y restauración de la revisión (~88-95 s por apply de Cloud Run) terminan ~185-195 s después de iniciar la medición, más allá de los 180 s de la medición (DEVIATIONS 11.4, decisión C-37 por defecto): C' con medición de 360 s se recortó por tiempo (ver 7.2).
- **D:** `c2-d-base-r1` **no verificado**: el job no encontró ninguna línea `payment_retry` de orders que pruebe que el fallo del PSP llegó a la ruta de pago dentro de la ventana (R2, R3, R5 y R6 sin valor). No se reporta como PASS ni FAIL de R5/R6; los 1.281 huérfanos y el R4 = 2 se registran como informativos (DEF-06). D' (fallo verificado, retención >= 90 s) se recortó por tiempo; ver 7.2.

### 5.4 C3 a C6, trade-offs y regresión de P3

| Escenario | Estado | Qué contendrá |
|---|---|---|
| C3 sala de espera (BASE, FLASH, C3P) | **PENDIENTE — se completa al terminar la corrida** | Plan: compuerta del rate limit por IP y BASE x3; S1 a S6, forma de degradación, causas de no-admisión y decisión C3/C3' |
| C4 seguridad (AC3 a AC6) | **PENDIENTE — se completa al terminar la corrida** | Plan: AC3, AC4a/c, AC6 y AC5a si hay tiempo; X1 por caso (N = 20), X2 (trazabilidad en logs), X3 (impacto de AC3, D-07), X4 (triaje SAST/SCA/DAST) |
| Trade-offs combinados | **PENDIENTE — se completa al terminar la corrida** | costo, redundancia y riesgo residual de cada táctica; cruces no reverificados y su razón |
| Regresión de P3 | **PENDIENTE — se completa al terminar la corrida** | Plan: una repetición (x1) de las pruebas de P3 sobre la configuración con tácticas activadas |

#### C5: desplegabilidad bajo carga (variante X, cambio de revisión de orders)

**Veredicto: PENDIENTE (r4–r6 en curso).** Las reps r1 a r3 se reportan pero **no forman el veredicto**, por un error del operador (DEVIATIONS 11.6):

- **Error 1 (script del operador, no la plataforma):** el destino del rollback se leyó como `status.traffic[0].revisionName` (una revisión etiquetada al 0 %) y no como la revisión al 100 % previa al cambio. r1 a r3 hicieron rollback a `aforo-orders-00002-gum` (imagen `sha256:dff0bd81…`, construida el 2026-12-09, 9 días) en lugar de `aforo-orders-00020-glp` (`sha256:502c5ed8…`). La ventana de rollout es válida; la de rollback es una amenaza a la validez, porque el destino es otra versión.
- **Error 2 (hallazgo de `make deploy`):** `make deploy` lista la corrida del dispatch 5 s después de `gh workflow run` y puede observar la corrida **anterior**. En r2 observó la de r1 (`50346304798`), la marca `shift_start` reutilizó la hora de r1 y r2 quedó INCOMPLETE. La condición de carrera está en `make deploy` de `main`: se reporta como hallazgo y no se corrigió en la ventana.
- **Corrección (solo operador; estímulo, umbrales y mecanismo sin cambio):** destino del rollback = la única revisión con `percent==100` antes del despliegue (se registra su digest; se aborta si no hay exactamente una) y la corrida de GitHub se resuelve como la de `workflow_dispatch` de `service-orders.yml` creada tras `deploy_start` (holgura de 60 s) y se espera a que termine antes de `c5.shift.mjs --mark`.

| Corrida | Veredicto | D1 | D2 (ratio p95 POST /orders) | D3 (rollback, s) | Rol |
|---|---|---|---|---|---|
| `c5-x-base-r1` | PASS | 0 | 1,064 | 23 | reportada, rollback a revisión equivocada |
| `c5-x-base-r2` | INCOMPLETE | n/d | n/d | n/d | reportada, marca reutilizada (error 2) |
| `c5-x-base-r3` | FAIL | 2 | 1,115 | 19 | reportada, rollback a revisión equivocada |
| `c5-x-base-r4..r6` | **PENDIENTE (r4–r6 en curso)** | pendiente | pendiente | pendiente | **forman el veredicto** |

En r3 las 2 fallas de D1 son peticiones `POST /orders` con estado 0 (sin respuesta) dentro de la ventana de rollout (`shiftToFullS` 19 s); r1 tuvo 0 de 617. Con solo dos reps valoradas no se infiere una tasa. Nota de sesgo: el umbral de D3 (<= 60 s) es indulgente (~7 veces los 8,3 s medidos) y favorece al PASS.

#### C6: integrabilidad de un nuevo consumidor de `OrderPaid`

Ensayo **de diseño** asistido por IA (sub-agente de Claude Code), en la rama `quality/p4-c6-trial` (nunca en `main`), sobre `functions/ticket-issuance-stub` (valida el envelope, 400 a DLQ; deduplica por `messageId` de forma durable con Firestore y registra `ticket_issuance_requested`). Detalle en `results-C6.md` y `c6/time-log.md` de esa rama.

| Medida | Primer veredicto | Después de la táctica (consumidor `expiry-audit-stub`) |
|---|---|---|
| I1 líneas fuera del elemento nuevo | **FAIL**, 7 líneas contadas | **PASS**, 0 |
| I2 pruebas existentes cambiadas | PASS, 0 | PASS, 0 |
| I3 extremo a extremo con 3 pagos reales | **no ejecutada** | no ejecutada |
| I4 esfuerzo | ~0,12 h (asistido por IA, ~7 min); 6 pasos de despliegue en vivo | fase A ~0,17 h, fase B ~0,13 h |
| I5 rechazo de envelope inválido y dedup | PASS solo con evidencia unitaria (6/6, Firestore **simulado**) | igual (6/6) |

- **Diagnóstico de I1:** el acoplamiento está en infraestructura, no en código (`@aforo/common` no cambió: `parsePushEnvelope` no depende de Nest y `consumeOnce` acepta cualquier `InboxStore`). Las 7 líneas: 6 del IAM de Firestore del consumidor (`roles/datastore.user`) y 1 del cableado del `dlq-monitor` (sin ella la DLQ nueva no tiene disparador y no alertaría, E-05). El bloque de módulo nuevo y la entrada de suscripción no cuentan por la regla fijada. Las 18 líneas generadas de `package-lock.json` se reportan pero **no se cuentan** (declarado antes de medir).
- **Táctica (intermediario):** módulo Terraform `infra/modules/push-consumer` que agrupa función, suscripción push OIDC con DLQ, disparador de `dlq-monitor` e IAM del inbox. Costo único: 6 archivos, +220 / -19 líneas.
- **Reverificación:** con un segundo consumidor (`expiry-audit-stub`, sobre `aforo.inventory.reservation-expired`) I1 = 0 (PASS) e I2 = 0 (PASS).
- **I3 no ejecutada:** habría puesto en riesgo el entorno compartido en las últimas horas y competía con las ventanas de carga. Por eso I5 solo tiene evidencia unitaria (falta Firestore real, FLT-06 y rechazo OIDC).
- **Trade-offs:** el módulo duplica lógica de `modules/pubsub-topic` (puede divergir); el flujo de CI por función y la lista `FUNCTIONS` del `Makefile` siguen siendo ediciones por consumidor y quedan fuera de la regla de conteo (no se escribieron); validado solo sintácticamente (`terraform fmt` y `validate`), **nunca aplicado**; el esfuerzo asistido por IA no es comparable con horas humanas.

## 6. Tácticas y reverificación

| Escenario | Primer veredicto | Diagnóstico | Táctica (categoría) | Veredicto después | Costo de la táctica |
|---|---|---|---|---|---|
| C1-P | FAIL, M1 = 603 ms | `createTask` síncrono (~170 ms por 201 en N, ~350 ms extra bajo ráfaga) y cola del pool de 2 conexiones | T(C1): keep-alive HTTPS + token precargado para `createTask`; `DB_POOL_MAX` 2 a 6 con `max_instances` 3 a 1 (reducir sobrecarga + aumentar recursos) | **FAIL**, M1 = 1.304 ms (`c1-p-t2-r1..r3`: 1.184 / 1.497 / 1.304) frente al control del mismo día 1.301 ms (`c1-p-ctl-r1`) | inventory pasa a una sola instancia: punto único de fallo y sin margen horizontal sobre 80 peticiones concurrentes; nuevas esperas `Lock transactionid` en la fila caliente del sector |
| C1-P100 | FAIL, M1 = 410 ms | igual | igual | **FAIL**, M1 = 614 ms (`c1-p100-t2-r1`, una rep) | igual |
| C2-A | FAIL (R1 y R4 en cada rep) | orders -> inventory excede su timeout de 2,0 s durante el bloqueo; orders no compensa (DEF-06) | T1 `DEADLINE_PROPAGATION` (propagación de deadline + fail fast, solo la llamada de pago de orders) | **FAIL** x3 (`c2-a-t1-r1..r3`: R1 = 63 / 72 / 61, R4 = 22 / 29 / 19; control `c2-a-ctl-r1`: R1 = 59, R4 = 17). Resultado negativo: no toca la ruta de DEF-06 | costo de latencia por fail fast: presupuesto de 4,5 s por request de pago; sin cambio de estado en la reserva |
| C2-A | FAIL (R1 y R4 en cada rep) | igual; la reserva se confirma en inventory después de que orders ya respondió 500 | **T1'** (propagación de deadline hacia inventory y rollback antes del COMMIT; margen 200 ms; cabecera `X-Request-Deadline`). Categoría Bass: disponibilidad, prevenir / recuperar de fallos (timeout + rollback de transacción) | **FAIL**, pero con efecto: `c2-a-t1p-r1..r3` R1 = 4 / 4 / 5, R4 = 1 / 1 / 1; control del mismo día `c2-a-ctl-r2` (flags apagados): R1 = 65, R4 = 4. Huérfanos -93 % (65 a 4,3 de media) frente a un umbral de 0 | una comprobación de presupuesto antes del COMMIT y un ROLLBACK + 500 INTERNAL cuando se agota (421 líneas `deadline_rollback` en las corridas de A/B con T1'); dos flags (`DEADLINE_INTO_INVENTORY` en orders, `DEADLINE_ROLLBACK` en inventory); cabecera interna, contratos sin cambio; se descartan reservas que no caben en el margen aunque el comprador habría llegado a tiempo; R3 sin cambio (~2,2 s) |
| C2-B | FAIL (1 de 3 reps) | carrera de recuperación del pool tras la terminación de conexiones | T1' (T1 sin corridas en B, DEVIATIONS 11.5) | **FAIL** (agregado por la regla "cualquier rep violada"): `c2-b-t1p-r1..r3` R1 = 2 / 2 / 0, R4 = 1 / 1 / 0; r3 PASS. Base: R1 = 0 / 0 / 49 | igual; el efecto no es atribuible solo a T1' por la inestabilidad conocida de B (ver 5.3) |
| C2-C | FAIL x3 | huérfanos por falta de compensación; R2/R3 no medibles a 180 s | ninguna definida (candidata: compensación en orders, DEF-06) | no reverificado: C' (360 s) se recortó por tiempo | por definir |
| C2-D | no verificado | fallo del PSP sin evidencia de llegada a la ruta de pago | T1 (fail fast sobre la llamada al PSP) | no reverificado: D' se recortó por tiempo; sigue **no verificado** | por definir |
| C6 | FAIL, I1 = 7 líneas | IAM del inbox y cableado de `dlq-monitor` por consumidor (acoplamiento en infraestructura) | intermediario: módulo `push-consumer` (reducir acoplamiento) | **PASS** con segundo consumidor: I1 = 0, I2 = 0 (ver 5.4) | 6 archivos, +220 / -19, único; duplica lógica de `modules/pubsub-topic`; solo validado sintácticamente |

**Análisis de C1.** El control del viernes (`c1-p-ctl-r1`, flags apagados) dio M1 = 1.301 ms y M2 = 894 ms; con la táctica, M2 cae a 317 / 325 / 290 ms (mediana 317, -65 % frente al control): el **término del pool queda eliminado**. M1 no mejora (1.304 frente a 1.301 ms, dentro del ruido entre reps), de modo que el término dominante es el `createTask` síncrono dentro del camino 201, cuya sobrecarga local (TLS, token) la táctica no redujo, por lo que la causa está en la latencia de la API o en su llamada síncrona. Con 6 conexiones sobre la misma fila caliente aparecen esperas `Lock transactionid` (11 muestras en las primeras corridas con T(C1), decisión C-34; ~1 por corrida en la base): **el trade-off observado**, que el diagnóstico había previsto como riesgo. La próxima táctica candidata, **no ejecutada**, es programar la expiración por el outbox tras el commit (misma mecánica de expiración, fuera de la ruta crítica); requiere una decisión de diseño. El veredicto contra el control del mismo día es FAIL y no contra el 603 ms del jueves, porque el control derivó de 603 a 1.301 ms entre jueves y viernes (el cambio es probablemente del entorno, p. ej. latencia de Cloud Tasks o falta de condicionamiento, y no de la táctica): amenaza a la validez.

**Atribución.** T(C1) combina dos tácticas (reducir sobrecarga con keep-alive y aumentar recursos con pool 6 e instancia única) en un solo flag, por lo que sus efectos no son separables; se reporta como una táctica combinada.

**Análisis de C2.** Los FAIL de A, C y D comparten el mecanismo de DEF-06: la reserva se confirma en inventory después de que orders ya respondió 500. T1 (`DEADLINE_PROPAGATION`) solo acota la llamada de pago y no toca esa ruta: sus tres reps de A (`c2-a-t1-r1..r3`) fallan con R1 = 63 / 72 / 61, igual que la base y el control (`c2-a-ctl-r1`, R1 = 59); es un **resultado negativo** y confirma que una táctica de deadline en el pago no resuelve los huérfanos de la reserva.

**T1' (deadline hacia inventory y rollback antes del COMMIT).** Es efectiva pero insuficiente. Frente al control del mismo día (`c2-a-ctl-r2`: R1 = 65, R4 = 4), A con T1' deja 4 / 4 / 5 huérfanos (-93 % de media) y R4 = 1 en cada rep; el agregado sigue siendo FAIL porque el umbral es 0 y se exige en cada rep. B con T1' queda en R1 = 2 / 2 / 0 y R4 = 1 / 1 / 0 (r3 PASS), también FAIL agregado. R2 (~10,8 s en A) y R3 (~2,2 s) no cambian. El margen de 200 ms **no se ajustó** y no se repitió ninguna corrida.

**¿R4 = 1 es el mismo residual?** Sí. R4 (`thresholds.json`) suma, tras la recuperación, sobreventa, compradores con más de una reserva ACTIVE, órdenes PENDING_PAYMENT sin reserva y los 409 `ACTIVE_RESERVATION_EXISTS` contra el mismo comprador en la población `pr` (reintento). En todas las corridas con T1' el `oracle.json` muestra sobreventa = 0, compradores con múltiples reservas = 0 y órdenes sin reserva = 0; el R4 es exclusivamente `selfConflictPr.activeReservationExists` y coincide con el número de huérfanos de la población `pr` en cada corrida (A r1..r3: 1 / 1 / 1; B r1 y r2: 1 / 1; control: 4 y 4). Una reserva cuyo COMMIT termina en la ventana entre la comprobación de presupuesto y el retorno de la respuesta por la red (más el margen de 200 ms) queda ACTIVE cuando orders ya respondió 500; el reintento del comprador recibe 409 sobre su propia reserva. Los huérfanos restantes de `pa` (A: 3 / 3 / 4; B: 1 / 1) son el mismo residual sin reintento. Es una inferencia a partir de los conteos y de la definición de la medida: no se instrumentó el instante del COMMIT frente al límite.

## 7. Hallazgos y limitaciones

### 7.1 Defectos encontrados

- **DEF-06 (candidato **CONFIRMADO**, severidad Mayor): reservas ACTIVE sin orden hasta el TTL.** Si orders agota su timeout de 2,0 s hacia inventory (o recibe un 5xx), responde 500 pero inventory completa después la reserva y orders nunca la libera: `createOrder` (`services/orders/src/orders/orders.service.ts`) no tiene compensación y `services/orders/src` no contiene llamada de liberación. Las reservas quedan ACTIVE sin orden hasta que vence el TTL de 480 s, retienen hasta 26 % de la capacidad (1.037 de 4.000 asientos en `c2-c-base-r2`; 1.281 de 5.300 en `c2-d-base-r1`) y no producen sobreventa. Evidencia: el número de huérfanos de la población `pa` es igual al de peticiones `pa` con 500 en orders y 201 en inventory (392, 204, 453, 1) en `c2-c-base-r1..r3` y `c2-d-base-r1`; la lectura se hizo antes del primer `expires_at`. El mismo patrón aparece con un bloqueo de fila de 5 s sin reemplazo de revisión (`c2-a-base-r1..r3`, `c2-a-ctl-r1`), de modo que el reemplazo de revisión no es la causa única. **Residual tras T1':** con la propagación de deadline hacia inventory y el rollback antes del COMMIT (margen 200 ms) los huérfanos de A bajan de 65 a 4-5 por rep (-93 % frente al control del mismo día) y los de B a 0-2, pero no a 0: queda la ventana entre la comprobación de presupuesto y el COMMIT más el retorno por la red, que ninguna comprobación previa al COMMIT cierra. T1 (solo orders) no tuvo efecto en esta ruta. Cerrarla exige compensación en orders (candidata, no ejecutada); el margen no se ajustó. Análisis completo: [`def-06.md`](def-06.md).
- **Usuarios QA en `cloudsqlsuperuser`** (hallazgo de seguridad del entorno de prueba): `qa_reader` y `p4_injector`, creados por la API de Cloud SQL, son miembros de `cloudsqlsuperuser`; privilegio mayor al necesario (`results/findings-notes.md`). Sin efecto sobre las medidas.
- **Condición de carrera en `make deploy`** (hallazgo de C5, DEVIATIONS 11.6): lista la corrida del dispatch 5 s después de `gh workflow run` y puede observar la corrida anterior; en `c5-x-base-r2` observó la de r1 y la corrida quedó INCOMPLETE. Está en `main`; no se corrigió en la ventana.
- **Inestabilidad de B:** la recuperación del pool de orders tras terminar conexiones no es determinista (ver 5.3); falla con 1 de 3 reps y con r0.
- **Inventory degrada a 7-9 s de p50 bajo la carga de C2-C/D:** la causa raíz (reintentos de `pr`, 2 conexiones por instancia, fila caliente con esperas `transactionid`) no quedó aislada y se recomienda investigarla antes de cualquier táctica.

### 7.2 Limitaciones y conclusiones que no se sostendrían en producción

| Limitación | Razón |
|---|---|
| **Entorno `dev` de una región y `db-f1-micro`** (`max_connections=25`) | Los FAIL de C1 y la degradación de inventory son límites de esta configuración; producción tendría otro nivel de base de datos y más instancias. |
| **Pasarela de pago simulada** (test double con inyección de fallos) | R5/R6 y el comportamiento ante un PSP real (latencias, semánticas de idempotencia) no están medidos. |
| **C1-F no es arranque en frío** | Con el scheduler de housekeeping siempre hay una instancia (ADR-0002); no hay evidencia de latencia de arranque en frío. |
| **Deriva del control de C1** (603 -> 1.301 ms entre jueves y viernes) | El efecto de T(C1) solo es comparable con el control del mismo día; la cifra del jueves no sirve de línea base para el viernes. |
| **T(C1) combina dos tácticas** | La atribución del efecto no es separable (reducir sobrecarga y aumentar recursos en un mismo flag). |
| **Tamaño de muestra** | Tres reps por variante, K con un nivel, F con una rep válida, C2-D con una rep: las cifras de K, F, R y D son indicativas, no veredictos. |
| **C2-C: R2 y R3 no medibles** | Reemplazo y restauración (~190 s) exceden la medición de 180 s; C' (360 s) se recortó por tiempo, así que R2/R3 no son medibles en 180 s. |
| **C2-D no verificado** | El fallo del PSP no se comprobó en la plataforma; D' (fallo verificado, retención >= 90 s) se recortó por tiempo: C2-D sigue "no verificado", sin veredicto de R5/R6. |
| **T1' con margen no ajustado y sin repetir** | El margen de 200 ms es el inicial; no se exploró otro valor ni se repitió ninguna corrida: el -93 % es una observación de tres reps contra un control de una rep. |
| **C5 r1..r3 con rollback a revisión equivocada** | El veredicto de C5 se calcula sobre r4..r6 (pendiente). |
| **C6 de diseño, asistido por IA, sin aplicar** | I3 no ejecutada; I5 solo con Firestore simulado; Terraform solo validado sintácticamente; el esfuerzo asistido por IA no es comparable con horas humanas; fuera de `main`. |
| **Sin fallos combinados ni de latencia entre servicios** | Cada FLT se inyecta solo; no hay evidencia sobre interacciones. |
| **Usuarios QA con más privilegio que el necesario** | Los instrumentos podrían ver más que el sistema medido concede; sin efecto en las cifras. |
| **Generador en la misma nube** | La red del generador al gateway no representa clientes reales. |
| **Pase de cola sin verificar (D-07), login simulado (D-06)** | Los caminos de seguridad y de sala de espera no equivalen a producción. |
| **Costo real y resto de limitaciones (C3 equivalencia del rate limit, contador fragmentado no implementado)** | **PENDIENTE — se completa al terminar la corrida**, con los resultados de C3 y C4. |

**Amenazas a la validez ya registradas:** `c2-a-cal-r0` y `c2-d-cal-r0` cubren la calibración de A/B y C/D; `c1-n-cal-r2` quedó anulada por un escaneo ZAP solapado (se repitió como `c1-n-cal-r3`); `c1-p-cal-r1` falló por el arranque del calentamiento (corregido, `c1-p-cal-r2` pasa); `c1-f-base-r1` se anuló (DEVIATIONS 6).
