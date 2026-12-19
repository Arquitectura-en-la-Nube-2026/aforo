# Informe P4: verificación de calidad a nivel de sistema (Aforo, Equipo E)

**Estado: todas las corridas terminaron; el entorno se apagó el 18-dic a las 20:25 (verificado).** Los IDs de corrida, de medida y los identificadores de código se mantienen tal cual. Todas las cifras salen de `quality/p4/evidence/<run-id>/{metrics.json,verdict.txt}`; las tablas completas (generadas por `gen-tables.mjs`) y las amenazas a la validez ya registradas están en [`tablas-evidencia.md`](tablas-evidencia.md).

## 1. Equipo

Equipo E: David Julián Guzmán Cárdenas, Cristian Daniel Montañez Pineda, Daniel Felipe Soracipa, Juan Esteban Cárdenas Huertas, Juan José Medina y Sergio Alejandro Ruiz Hurtado.

## 2. Sistema de software

**Aforo** es una plataforma de venta de entradas. La versión bajo prueba implementa un camino feliz de compra (login, catálogo, sala de espera, reserva, pago simulado, orden pagada) desplegado en GCP (`aforo-teamf`, `southamerica-east1`): cinco servicios NestJS (gateway, catalog, queue, orders, inventory) y una app Next.js en Cloud Run; dos funciones (`prewarmer`, `dlq-monitor`) y un mock de pasarela de pago con inyección de fallos; Pub/Sub, Cloud Tasks, Cloud Scheduler, Cloud SQL (PostgreSQL) y Memorystore Redis (solo en ventanas de prueba). Ningún servicio lee la base de otro y los eventos salen por outbox transaccional.

- **Repositorio:** https://github.com/Arquitectura-en-la-Nube-2026/aforo
- **Versión bajo prueba:** etiqueta `v1.0.0-p4-base` (`dd8343b`, sobre `main`) para los primeros veredictos del jueves 17-dic, más las tácticas fusionadas en `main` el viernes 18-dic: PR #78 inventory `T_C1` (`64f63c0`), PR #79 orders `DEADLINE_PROPAGATION` (`dd84c70`), PR #80 infra `t_c1` (`66f80d3`), PR #81 inventory `DEADLINE_ROLLBACK` (`08426e5`) y PR #82 orders `DEADLINE_INTO_INVENTORY` (`8afc862`); #81 y #82 forman T1' (contratos sin cambio). Todas llegan apagadas por defecto (comportamiento idéntico a la base). Imágenes inmutables desplegadas por digest; `env.json` de cada corrida registra los digests servidos.
- **Umbrales:** `quality/p4/thresholds.json`, etiqueta `p4-thresholds` (`f0f861f`) antes de la primera corrida medida; única excepción pactada: `C1.M6.value` (commit `2e23a64`), fijado tras C1-N y antes de C1-P. SHA-256 vigente `3f0ec388…`.

Configuración medida en `dev` (de `env.json`, p. ej. `c1-p-base-r1`): gateway concurrencia 80, máx. 3 instancias; orders máx. 1 instancia (breaker en memoria, ADR-0005); inventory máx. 3 instancias con `DB_POOL_MAX=2` por instancia; Cloud SQL `db-f1-micro` con `max_connections=25`; generador k6 0.55.0 en Cloud Run Job `aforo-p4-runner` (4 vCPU / 8 GiB; CPU <= 70 % exigida). Limitaciones deliberadas del prototipo: el pase de cola se reenvía pero no se verifica (D-07), el login es simulado (D-06) y, por el scheduler de housekeeping (ADR-0002), ningún servicio llega a cero instancias.

## 3. Escenarios de atributos de calidad

Seis escenarios, un atributo cada uno, con los seis elementos (fuente, estímulo, artefacto, entorno, respuesta, medida de respuesta) y el riesgo que justifica probarlo. Umbrales congelados antes de medir; cada uno lleva su fuente: `REPO` (documento del repositorio), `THEORY` (teoría del curso), `MEASURED` (evidencia previa), `COURSE` (enunciado de P4) o **[ASUNCIÓN]** (fijada por el equipo, con su justificación).

| ID y riesgo | Fuente | Estímulo | Artefacto | Entorno | Respuesta | Medida de respuesta (umbral, fuente) |
|---|---|---|---|---|---|---|
| **C1** desempeño / escalabilidad de la reserva. *Riesgo:* en la apertura llegan ráfagas de compradores; si la reserva supera 300 ms o pierde conexiones se rompe E-02 | Compradores autenticados (generador k6) | `POST /api/v1/orders`: pulsos de 500 llegadas cada 5 s (P); 20 it/s (N) | gateway, orders, inventory, Cloud SQL | `dev` en operación normal bajo carga, 2.000 asientos (100 en P100), instancias calientes | Reserva 201 o rechazo 409 sin sobreventa ni errores de pool | M1 p95 de inventory (201) <= 300 ms [REPO E-02]; M3 sobreventa = 0 [REPO E-02]; M4 errores de pool = 0 [REPO E-02] y **[ASUNCIÓN]** contar llegadas no servidas como error de pool (adición del equipo); M6 p95 de entrada <= 2 x mediana de C1-N = 613,714 ms, secundaria, **[ASUNCIÓN]** (la carga mayor se compara con la condición nominal del mismo sistema, L4 QS-1/QS-2; factor 2 = margen que el equipo acepta en una apertura) |
| **C2** fiabilidad ante fallos reales. *Riesgo:* un fallo de la base o de un servicio durante la compra puede dejar asientos retenidos sin orden | Fallo de infraestructura inyectado (FLT-01..04) bajo carga de compradores | A bloqueo de fila 5 s; B terminación de backends; C reemplazo de revisión de orders; D timeout del PSP | orders, inventory, Cloud SQL, mock del PSP | `dev` bajo carga (poblaciones `pr` reintento y `pa` abandono), sin degradación previa | Las reservas sin orden se liberan, el sistema se recupera y el estado queda consistente | R1 huérfanos = 0 a +60 s [REPO E-02]; R2 recuperación <= 60 s [REPO E-03]; R3 máx. por request <= 5,0 s **[ASUNCIÓN]** (presupuesto de diseño: 0,5 conexión orders -> inventory + 2,0 respuesta + 2,0 pool de orders + 0,5 salto del gateway; más allá el diseño rompe su propio presupuesto, análogo a L4 QS-3); R4 consistencia = 0 [REPO E-02 y state-machines.md; el 409 `ACTIVE_RESERVATION_EXISTS` contra el mismo comprador es **[ASUNCIÓN]**: un reintento idempotente no debe penalizar al cliente]; R5 <= 50 ms y R6 = 0 (solo D) [REPO D-18/E-06] |
| **C3** escalabilidad / elasticidad de la sala de espera. *Riesgo:* la sala de espera absorbe el pico mayor; perder lugares o dar 5xx destruye la confianza del comprador | Miles de compradores concurrentes (30 tareas) | Llegada masiva a `join` + apertura del stream SSE (BASE; FLASH con búsqueda de límite) | gateway, queue, Memorystore Redis, `prewarmer` | `dev`, sala abierta, calentamiento verificado del `prewarmer`, enfriamiento verificado entre reps | Posición asignada, stream sostenido, admisión; escala el gateway | S1 join p95 <= 2 s [REPO E-01]; S2 5xx = 0 [REPO E-01]; S3 no admitidos = 0 **[ASUNCIÓN]** (derivada de E-01: un stream perdido es un lugar perdido percibido; el desglose por causa es la medida informativa y la predicción de Little está en `c3/prediction.md`); S4 recuperación <= 60 s **[ASUNCIÓN]** (cota de E-03 transferida); S5 capacidad extra <= 90 s [REPO E-01]; S6 solicitudes en arranque en frío = 0 [REPO E-01] |
| **C4** seguridad ante comportamiento desconocido. *Riesgo:* controles cuyo comportamiento real no se conoce (pase de cola sin verificar, límite de tasa, webhook) | Atacante externo sin credenciales (AC4b con token de cuenta ajena; AC6 con notificación capturada) | AC3 acaparar un sector sin cola; AC4 acceso directo a servicios internos; AC5 abuso del límite de tasa (XFF falso, borde de ventana, FLT-05); AC6 repetición del webhook de pago | gateway, URLs internas `*.run.app`, limitador en Redis, webhook de orders | `dev` en operación normal, evento nuevo por caso (100 asientos) | El ataque falla y queda registrado con IP o identidad | X1 exploits/intentos = 0/20 por caso [THEORY L4 QS-4; REPO E-08]; X2 intentos con línea de log identificable = 1 **[ASUNCIÓN]** (U5 5.2: un ataque exitoso sin registro es otro hallazgo); X3 AC3 descriptivo; X4 hallazgos de herramientas triados = 1 [COURSE PD4 3.3; L4 7.2] |
| **C5** desplegabilidad bajo carga. *Riesgo:* un cambio de versión en horario de venta no puede perder compras | Operador / pipeline de CI | Despliegue de una revisión nueva de orders y rollback, con carga constante | servicio orders (Cloud Run), workflow `service-orders.yml` | `dev` con carga estable (7.000 asientos, 900 s) | El tráfico se desplaza sin fallos y el rollback restaura la revisión previa | D1 requests fallidos = 0, rollout y rollback por separado [REPO D-19]; D2 ratio de p95 <= 1,5 **[ASUNCIÓN]** (margen tolerado en un cambio de revisión); D3 rollback <= 60 s **[ASUNCIÓN]** (8,3 s MEASURED + cota E-03; ~7 veces lo medido, sesgado a PASS); D4 un solo comando [COURSE PD4 3.3, cumplimiento] |
| **C6** integrabilidad de un consumidor nuevo de `OrderPaid`. *Riesgo:* cada consumidor nuevo no debe exigir cambios en elementos existentes | Desarrollador del consumidor | Agregar un consumidor que cumpla las obligaciones de `contracts/events/README.md` | `functions/<consumidor>`, `infra/`, `@aforo/common/envelope` | Diseño sobre el repositorio (rama `quality/p4-c6-trial`, nunca `main`) | El consumidor valida el envelope, deduplica de forma durable y recibe push autenticado | I1 líneas fuera del elemento nuevo = 0 [REPO CLAUDE.md, contracts/events]; I2 pruebas existentes cambiadas = 0 [THEORY L4 8]; I3 extremo a extremo <= 90 s **[ASUNCIÓN]** (flush de outbox tras commit + push; red de seguridad de housekeeping 60 s + entrega push, ADR-0002); I4 esfuerzo (reporte, U5 5.5); I5 rechaza envelope inválido y deduplica [contracts/events/README.md] |

**Regla de veredicto de C1:** PASS si y solo si M1 <= 300 ms (mediana de r1..r3), M3 = 0 y M4 = 0 (en cada rep). M6 es secundaria y no entra al veredicto. **Reglas de C2:** el veredicto de A..D es el agregado de las reps; R1 y R4 se exigen en cada rep, R2 y R3 por mediana. **Triaje de C4 (regla fijada antes de los resultados):** un hallazgo se confirma solo con un exploit reproducible; un falso positivo exige justificación; el conteo de una herramienta no cierra hallazgos.

## 4. Diseño de pruebas

Cada escenario sigue un enfoque y un modelo de estímulo (PD4 3.2). Todo corre en el Cloud Run Job `aforo-p4-runner` (4 vCPU / 8 GiB, k6 0.55.0 y extractores Node; C3 usa `aforo-p4-runner-c3`, 30 tareas de 1 vCPU / 2 GiB en paralelo). Cada corrida de carga empieza con una fase k6 `warm_up` (5 it/s x 30 s, evento separado, etiqueta `scenario=warm_up`); los umbrales aplican solo a `scenario=measure` (excepciones: C1-F y C3).

| Escenario | Enfoque | Modelo de estímulo | Generador y punto de aplicación | Reset del entorno | Instrumento | Regla de veredicto |
|---|---|---|---|---|---|---|
| **C1** | carga + búsqueda de límite + variación | Llegadas abiertas: N 20 it/s x 90 s; P 4 pulsos de 500 llegadas cada 5 s (veredicto principal); P100 igual con 100 asientos (M3 confirmatoria); K búsqueda de la rodilla; F apertura "warm open"; R recuperación | `c1.js` (k6) sobre `POST /api/v1/orders` del gateway público | Evento nuevo `p4-<run-id>`; precheck del oráculo (0 bloqueos, 0 reservas ACTIVE); ~8-10 min entre reps por el TTL de 480 s | `series.ndjson` de k6; log de inventory por ID de correlación; `activity.ndjson` (`pg_stat_activity` cada 1 s); oráculo SQL | Mediana de r1..r3 para M1; M3 y M4 en cada rep |
| **C2** | inyección de fallos | Modelo de fallo (clase / lugar / duración / frecuencia): FLT-01 bloqueo de fila (BD, fila caliente, 5 s, una vez a t = 55 s); FLT-02 terminación de backends (BD, instantáneo, una vez); FLT-03 reemplazo de revisión de orders (plataforma, ~88-95 s, operador); FLT-04 timeout del PSP (dependencia externa, retención, `make fault MODE=timeout`); poblaciones `pr` (reintenta) y `pa` (abandona) codificadas en el UUID | `c2.js` (k6) sobre `POST /api/v1/orders`; el fallo lo inyecta el job (A, B) o el operador con `make p4-mark` (C, D) | Igual que C1, más calibración y `r0` | Igual, más journal del PSP y marcas `fault_start` / `fault_end` | R1 y R4 por rep; R2 y R3 por mediana; agregado de las reps |
| **C3** | carga + búsqueda de límite | BASE (E-01 literal, x3) y FLASH (límite, 1-3 reps) sobre join + stream SSE | `c3-sse.mjs`, 30 tareas en paralelo sobre el gateway | Evento nuevo; enfriamiento verificado (`c3/cooldown.md`) | `c3.metrics.mjs`; predicción de Little previa | S1 a S6 de `thresholds.json` |
| **C4** | explotación de debilidades + SAST/SCA/DAST | Modelo de ataque: activos (sector de asientos, servicios internos, limitador de cola, pagos), atacante externo sin credenciales, puntos de entrada gateway / `*.run.app` / webhook; N = 20 intentos por caso (AC3 a AC6) | `security/ac3..ac6.mjs` | Evento nuevo (100 asientos, TTL 30 s) | Una línea por intento, Cloud Logging, oráculo | X1 = 0/20 por caso; triaje con la regla de la sección 3 |
| **C5** | prueba de cambio + sonda de carga | Cambio: despliegue de una revisión de orders y rollback a la revisión al 100 % previa; "hecho" = nueva revisión al 100 % + 60 s | `c5.js` (k6, 900 s) con `make deploy SERVICE=orders` | Evento nuevo (7.000 asientos); reps sobre el mismo commit de `main` | Marcas de plataforma, `c5.shift.mjs`, log de la corrida de CI | D1 en cada rep (rollout y rollback por separado); D2 y D3 por mediana |
| **C6** | prueba de cambio | Clase adaptive (consumidor nuevo) y, para la táctica, perfective (intermediario); "hecho" = el consumidor cumple todas sus obligaciones | Ensayo de diseño asistido por IA sobre `functions/ticket-issuance-stub` | Rama aparte, nunca `main` | Conteo de líneas por la regla fijada; pruebas unitarias | I1 e I2 = 0; I5 sí/sí |

- **Reps y calibración:** por variante, una calibración (`CAL-PASS` exige CPU del generador <= 70 %, 0 iteraciones descartadas y llegadas = planificadas; DEVIATIONS 10.5), una corrida de condicionamiento `r0` (se conserva y se descarta) y tres reps contadas `r1..r3`. **INCONCLUSIVE** solo por CPU > 70 %, calibración fallida, precheck fallido o digests/config distintos de `env.json`.
- **Reverificación de tácticas:** control del mismo día con todos los flags apagados, mismas reps y umbrales que la base (salvo donde se declare n = 1); el veredicto se emite contra ese control.
- **Medidas:** M1 y M2 son el p95 de `latencyMs` de inventory para 201 y 409; M4 = (llegadas - 201 - 409 legítimos) / llegadas (DEVIATIONS 8 y 10).
- **Entorno:** `dev` único encendido solo en ventanas (jueves corridas base; viernes tácticas) y apagado con `make p4-down`; un solo operador. Un umbral nunca se cambia ni un oráculo se relaja tras ver un resultado. **Cobertura mínima válida** (jueves 08:15, DEVIATIONS 2): C1-K con un nivel exploratorio, C1-R no ejecutada, C2-D de una sola rep indicativa.

## 5. Implementación y ejecución

### 5.1 Herramientas y comandos

El operador lanza cada corrida y exporta la evidencia a `quality/p4/evidence/<run-id>/` con `run.json`, `env.json`, `metrics.json`, `verdict.txt` y datos crudos (índice en `evidence/INDEX.md`).

| Acción | Comando |
|---|---|
| Entorno y verificación | `make p4-up`, `make p4-check`, `make p4-down` |
| Corrida (por variante y rep) | `make p4-run` (scenario, variant, phase, rep; ID `<escenario>-<variante>-<fase>-r<n>`) |
| Fases | `cal`, `base`, `ctl` (control), `t2` (T(C1)), `t1` (T1) |
| Flags de táctica | `make apply T_C1=true` (inventory `T_C1=on`, `DB_POOL_MAX=6`, `max_instances=1`); `make p4-flag SERVICE=orders NAME=DEADLINE_PROPAGATION VALUE=on` |
| Fallos de C2 | A: `holdRowLock` 5 s; B: `terminateBackends`; C: `make apply` dirigido a `module.orders`; D: `make fault MODE=timeout` y luego `MODE=none` |
| Marcas y tablas | `make p4-mark` (`fault_start`, `fault_end`); `node quality/p4/report/gen-tables.mjs` |
| **Despliegue de un solo comando (PD4 3.3)** | `make deploy-all`: las 9 unidades desde `main`, en serie y en orden de dependencia, con rollback automático si una falla; imprime el tiempo total |

`make deploy-all` despliega código (cada unidad por su workflow de CI, ruta D-19); `make p4-up` solo enciende el entorno de medición (Cloud SQL, Memorystore, jobs, semilla) y no despliega código. Ensayo (C5-D4, `make deploy-all` del viernes 18-dic por la mañana, C-32): **1 comando**, 9 unidades desde `main` y resultado OK; tiempo total **33 min** frente a ≤ 20 min **[ASUNCIÓN]**. Se reporta tal como se calcula: el criterio de un solo comando se cumple y el tiempo **supera** la cifra supuesta (no figura en `thresholds.json`, donde D4 es solo de cumplimiento: `== 1` comando). No se repitió el ensayo.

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
- **Diagnóstico (decisión C-24):** la latencia de inventory incluye la transacción más el `createTask` síncrono de Cloud Tasks tras el commit; el camino 409 no lo tiene. En N, 201 es 151-192 ms y 409 es 11 ms, de modo que ~170 ms de un 201 no son base de datos. En P inventory nunca escaló (1 instancia, ~80 peticiones concurrentes) y usó como máximo 2 conexiones de BD; las esperas de BD son casi todas `idle in transaction / ClientRead`, sin saturación de CPU ni de bloqueos en Cloud SQL. El recurso saturado es la ruta crítica de la instancia: (1) cola para el pool de 2 conexiones (p95 de 409 de 11 a 221 ms) y (2) `createTask` síncrono bajo ráfaga de ~80 llamadas, que explica la mayor parte de los ~420 ms adicionales de P frente a N (no se separó la latencia de la API de Cloud Tasks de la sobrecarga local de TLS/CPU sin una corrida adicional).
- **Revela / Decisión que fuerza:** revela un `createTask` síncrono en la ruta crítica y una rodilla entre 250 y 500 llegadas por pulso; fuerza a sacar la programación de la expiración al outbox (táctica candidata, ver 6).

### 5.3 C2: fiabilidad ante fallos (jueves noche y viernes)

| Variante | Veredicto | R1 por rep (huérfanos) | R2 mediana (s) | R3 mediana (s) | R4 por rep | Corridas |
|---|---|---|---|---|---|---|
| A (FLT-01, bloqueo de fila 5 s) | **FAIL** | 63 / 60 / 65 | 12,722 (<= 60) | 2,107 (<= 5) | 3 / 19 / 3 | `c2-a-base-r1..r3` (r0 descartada) |
| B (FLT-02, terminación de backends) | **FAIL** (2 PASS + 1 FAIL) | 0 / 0 / 49 | 9,991 | 0,378 | 0 / 0 / 2 | `c2-b-base-r1..r3` (r0 FAIL: R1 = 44, R4 = 5) |
| C (FLT-03, reemplazo de revisión de orders) | **FAIL** x3 | 1 / 1.037 / 465 | no medible | no medible | 0 / 3 / 0 | `c2-c-base-r1..r3` (r0 INCOMPLETE) |
| D (FLT-04, timeout del PSP; 1 rep) | **no verificado** (indicativa) | 1.281 (informativo) | no medible | no medible | 2 (informativo) | `c2-d-base-r1` |

- **A:** R1 y R4 se violan en todas las reps; R2 y R3 pasan. R3 ≈ 2,1 s coincide con el timeout de respuesta orders -> inventory (2,0 s): durante el bloqueo las reservas de orders mueren por timeout mientras inventory sigue procesándolas (ver DEF-06). R4 son 409 `ACTIVE_RESERVATION_EXISTS` en reintentos de la propia población. Control con flags apagados el viernes (`c2-a-ctl-r1`): FAIL, R1 = 59, R2 = 11,007 s, R3 = 2,269 s, R4 = 17, consistente con la base.
- **B:** pasó en r1 y r2 y falló en r3. En r3 `activity.ndjson` muestra 2 conexiones de orders `active` justo antes de la terminación (una en r1, ninguna en r2), 105 respuestas 500 solo de orders, un R3 de 2,099 s (el `connectionTimeoutMillis` de 2,0 s del pool de orders) y un R2 de 17,5 s frente a ~10 s: la recuperación del pool es una carrera sensible al estado de las conexiones, no determinista. Con tres reps (y r0 también FAIL) la probabilidad de FAIL de B no se puede estimar.
- **C:** R1 en r1 es 1; en r2 y r3 la latencia de inventory sube a 3,5-9 s (p50) justo después de que la nueva revisión recibe el 100 % del tráfico y orders responde 500 tras su timeout de 2,0 s con la reserva ya creada: R1 = 1.037 y 465 y R4 = 3 en r2. **R2 y R3 no son medibles** porque reemplazo y restauración de la revisión (~88-95 s por apply) terminan ~185-195 s después de iniciar la medición, más allá de los 180 s (DEVIATIONS 11.4, decisión C-37): C' con medición de 360 s se recortó por tiempo (ver 7.2).
- **D:** `c2-d-base-r1` **no verificado** (1 rep, indicativa): el job no encontró ninguna línea `payment_retry` de orders que pruebe que el fallo del PSP llegó a la ruta de pago dentro de la ventana (R2, R3, R5 y R6 sin valor). No se reporta como PASS ni FAIL de R5/R6; los 1.281 huérfanos y el R4 = 2 son informativos (DEF-06). D' (fallo verificado, retención >= 90 s) se recortó por tiempo.
- **Revela / Decisión que fuerza:** C2 revela que los timeouts sin compensación dejan reservas huérfanas (DEF-06) y fuerza a compensar o liberar en orders (endpoint de contrato). C2-B revela que la recuperación del pool no es determinista y fuerza a revisar la política de reconexión del pool de orders.

### 5.4 C3 a C6, trade-offs y regresión de P3

| Escenario | Estado | Qué contendrá |
|---|---|---|
| C3 sala de espera (BASE) | **FAIL** (ver C3 más abajo) | Compuerta GATE-B, BASE con 2 reps válidas en FAIL (S1 y S6); FLASH y C3P no se ejecutaron |
| C4 seguridad (AC3 a AC6) | AC3, AC4a, AC4c **PASS**; AC6a **INCOMPLETO**; X4 triaje sin Trivy | Detalle en "C4: seguridad" más abajo; AC6b/c y AC5a/b/c no se ejecutaron |
| Trade-offs combinados | Sin corridas dedicadas (recortadas por la ventana, W-17/W-22); argumentados con la evidencia | Ver "Trade-offs combinados" más abajo |
| Regresión de P3 | 34 pasan, 11 fallan, 5 omitidas; ningún fallo de API es nuevo respecto de P3; la capa UI no se verificó | Ver "Regresión de P3" más abajo |

#### Trade-offs combinados

No se ejecutaron corridas dedicadas de trade-offs (recortadas por la ventana, W-17/W-22); se argumenta con la evidencia ya reunida.

| Táctica | Costo / riesgo residual | Evidencia |
|---|---|---|
| T(C1) | Esperas por lock `transactionid` y una sola instancia de inventory: punto único de fallo y sin margen de escala horizontal | Sección 6 |
| T1' | Cuesta reservas revertidas, es decir compras fallidas adicionales bajo timeout; el margen de 200 ms no se ajustó | 421 líneas `deadline_rollback` en C2-A/B |
| Conjunto | La regresión de P3 se corrió con todas las tácticas activas a la vez (`T_C1`, `DEADLINE_PROPAGATION`, `DEADLINE_INTO_INVENTORY`, `DEADLINE_ROLLBACK`) | Siguiente subsección |

La verificación cruzada (PD4 3.4) de T(C1) sobre C2, C3 y C5 y de T1' sobre C1 **no se hizo**.

#### Regresión de P3

Suite completa de Playwright de P3 (`quality/p3/system-tests`), namespace `rehearsal` resembrado, con las tácticas combinadas activas (`config.txt`, `sha.txt`). Corrida 19:51-20:05: **34 pasan, 11 fallan, 5 omitidas** (`quality/p4/results/p3-regression/output.txt`). TC-F2-15 figura aparte como xfail (defecto conocido) y no cuenta entre los 11.

| TC | Capa | Clase | Causa |
|---|---|---|---|
| TC-F2-04 | API | defecto conocido P3 | q = 2^31 no devuelve 422; ya FAIL en la corrida oficial de P3 |
| TC-F2-15 | API | defecto conocido P3 | xfail confirmado en P3 |
| TC-F4-07 | API | defecto conocido P3 | el pedido queda PAID tras APPROVED sobre un pago DECLINED; ya FAIL (FR-20) en la corrida oficial de P3 (`quality/reports/p3/official`), sin evidencia de que lo cause una táctica |
| TC-F4-08 | API | inestable | falló en la corrida completa y pasó al repetirla |
| TC-F1-21, TC-F1-22, TC-F2-20, TC-F4-20, TC-F4-21, TC-F5-20, TC-SC1-01, TC-SC2-01 | UI | entorno | `browserType.launch: Executable doesn't exist`: el navegador de Playwright no estaba instalado en el portátil del operador |

Repetición parcial tras instalar el navegador (`output-rerun-ui.txt`, detenida a las 20:20 por el corte de las 20:40): se repitieron 6 de los 11; pasó 1 (TC-F4-08) y fallaron 5 (TC-F1-21, TC-F2-04, TC-F2-20, TC-F4-07, TC-F4-20). La causa de los fallos de UI repetidos **no se analizó** en la ventana (a analizar).

**Conclusión:** no hay evidencia de una regresión introducida por las tácticas en las pruebas de API: los fallos son defectos ya conocidos de P3 (incluido TC-F4-07) y un caso inestable. La capa UI **no quedó verificada** en esta regresión; se declara en 7.2.

#### C3: sala de espera, ola base (3.000 compradores en 60 s)

**Veredicto agregado: FAIL**, confirmado por `c3-base-base-r2-x2` (también FAIL): S6 (solicitudes servidas por instancias en arranque en frío durante el minuto 1, exigido en cada rep) falla en las dos reps válidas y la mediana de S1 es >= 2.697 ms (umbral <= 2.000 ms [REPO E-01]).

- **Compuerta del rate limit (`c3-gate-base-r0`, DEVIATIONS 11.7):** el humo vio **23 IP de salida distintas frente a las 100 requeridas** (ceil(3.000 x 2 / 60)) y **1.706 respuestas 429** (cliente y log del gateway coinciden). La herramienta marcó INCOMPLETE (4.466 < 6.100 peticiones enviadas, consecuencia de los propios 429); por la regla preaprobada por el líder (GATE-A exige >= 100 IP y 0 x 429) es **GATE-B**. `RATE_LIMIT_QUEUE_PER_MIN` se subió a 6.000 solo durante C3 y se retiró antes de C4: **amenaza a la validez declarada** (C3 mide la sala de espera sin el limitador por IP).
- **Calibración (`c3-base-cal-r0`):** CAL-PASS (CPU máx. 5,16 % <= 70 %, 0 descartadas, 9.000 peticiones).

| Corrida | Veredicto | S1 p95 join (ms) | S4 (s) | S5 (s) | S6 | Nota |
|---|---|---|---|---|---|---|
| `c3-base-base-r1` | INCONCLUSIVE | 1.806 | 6,56 | n/d | n/d | enfriamiento no verificado (cola con 2 instancias > mín. 1) y token vencido, 401 en Monitoring (DEVIATIONS 11.8) |
| `c3-base-base-r2` | INCONCLUSIVE | 1.166 | 2,2 | 5,64 | 510 | enfriamiento no verificado (gateway con 2 > 1); el comando del RUNBOOK crea una revisión nueva (DEVIATIONS 11.9) |
| `c3-base-base-r3` | **FAIL** | 3.284 | 3,13 | 11,73 | 511 | válida |
| `c3-base-base-r1-x2` | **FAIL** | 2.697 | 6,55 | 6,87 | 531 | válida (repetición extra de r1) |
| `c3-base-base-r2-x2` | **FAIL** | 3.174 | 2,15 | 14,9 | 109 | repetición extra de r2 (S2 = S3 = 0); confirma el agregado |

S2 = 0 y S3 = 0 en todas las reps: el sistema degrada **esperando, no rechazando** (sin 5xx ni flujos cortados), y S4 y S5 pasan. Fallan la latencia de unión (S1) y los arranques en frío (S6).

- **Diagnóstico: arranques en frío.** El mínimo prewarmed de 1 instancia de gateway y 1 de queue no absorbe la ola: durante el minuto 1 las solicitudes las sirven instancias que aún arrancan (S6 = 510 a 531 solicitudes) y el p95 de unión sube a 2,7-3,3 s; la mediana de S1 es 55 ms en r3, así que el problema es la cola de la distribución.
- **Contra la predicción (`quality/p4/c3/prediction.md`, ley de Little, fijada antes de medir):** concuerda en la forma de la carga (r3: pico 253 flujos concurrentes frente a ~250 previstos, media 151,9 frente a ~150) y en el signo de B2 (**S6 > 0**) y de B4 (S2 = S3 = 0); no se contrastó el resto de filas de la predicción en este informe.
- **Táctica candidata (T4, aumentar recursos, prevista en la sección 3):** subir el mínimo prewarmed y los recursos de gateway y queue para que el arranque en frío no caiga dentro de la ola. **No reverificada** en esta ventana por falta de tiempo (cada rep cuesta ~30 min con su enfriamiento); es el siguiente paso.
- **Revela / Decisión que fuerza:** revela que el prewarm de una instancia por servicio no cubre una ola de 50 llegadas/s y que el RUNBOOK de enfriamiento tiene un defecto de procedimiento; fuerza a dimensionar el mínimo de instancias (T4) y a esperar el enfriamiento sin actualizar el servicio.

#### C5: desplegabilidad bajo carga (variante X, cambio de revisión de orders)

**Veredicto sobre r4–r6: PASS 3/3** (D1 = 0 en las tres; D2 = 1,115 / 1,293 / 1,138 <= 1,5; D3 = 14 / 13 / 15 s <= 60 s). Los rollbacks fueron todos a `aforo-orders-00020-glp` (digest `502c5ed8…`). D4 (`make deploy-all`, ver 5.1): 1 comando, 33 min frente a ≤ 20 min [ASUNCIÓN]. El agregado de la herramienta incluye r1 a r3 y no es el veredicto. Las reps r1 a r3 se reportan pero **no forman el veredicto**, por un error del operador (DEVIATIONS 11.6):

- **Error 1 (script del operador, no la plataforma):** el destino del rollback se leyó como `status.traffic[0].revisionName` (una revisión etiquetada al 0 %) y no como la revisión al 100 % previa al cambio. r1 a r3 hicieron rollback a `aforo-orders-00002-gum` (imagen `sha256:dff0bd81…`, construida el 2026-12-09, 9 días) en lugar de `aforo-orders-00020-glp` (`sha256:502c5ed8…`). La ventana de rollout es válida; la de rollback es una amenaza a la validez, porque el destino es otra versión.
- **Error 2 (hallazgo de `make deploy`):** `make deploy` lista la corrida del dispatch 5 s después de `gh workflow run` y puede observar la corrida **anterior**. En r2 observó la de r1 (`50346304798`), la marca `shift_start` reutilizó la hora de r1 y r2 quedó INCOMPLETE. La condición de carrera está en `make deploy` de `main`: se reporta como hallazgo y no se corrigió en la ventana.
- **Corrección (solo operador; estímulo, umbrales y mecanismo sin cambio):** destino del rollback = la única revisión con `percent==100` antes del despliegue (se registra su digest; se aborta si no hay exactamente una) y la corrida de GitHub se resuelve como la de `workflow_dispatch` de `service-orders.yml` creada tras `deploy_start` (holgura de 60 s) y se espera a que termine antes de `c5.shift.mjs --mark`.

| Corrida | Veredicto | D1 | D2 (ratio p95 POST /orders) | D3 (rollback, s) | Rol |
|---|---|---|---|---|---|
| `c5-x-base-r1` | PASS | 0 | 1,064 | 23 | reportada, rollback a revisión equivocada |
| `c5-x-base-r2` | INCOMPLETE | n/d | n/d | n/d | reportada, marca reutilizada (error 2) |
| `c5-x-base-r3` | FAIL | 2 | 1,115 | 19 | reportada, rollback a revisión equivocada |
| `c5-x-base-r4` | PASS | 0 | 1,115 | 14 | **forma el veredicto** |
| `c5-x-base-r5` | PASS | 0 | 1,293 | 13 | **forma el veredicto** |
| `c5-x-base-r6` | PASS | 0 | 1,138 | 15 | **forma el veredicto** |

En r3 las 2 fallas de D1 son peticiones `POST /orders` con estado 0 (sin respuesta) dentro de la ventana de rollout (`shiftToFullS` 19 s); r1 tuvo 0 de 617. Con solo dos reps valoradas no se infiere una tasa. Nota de sesgo: el umbral de D3 (<= 60 s) es **[ASUNCIÓN]** indulgente (~7 veces los 8,3 s medidos) y favorece al PASS.

**Revela / Decisión que fuerza:** revela una condición de carrera en `make deploy` y un script de rollback que elige mal el destino; fuerza a resolver la corrida de CI por `workflow_dispatch` posterior a `deploy_start` y el rollback por la única revisión al 100 %.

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
- **Revela / Decisión que fuerza:** el acoplamiento está en la infraestructura (IAM y cableado de `dlq-monitor` por consumidor); fuerza a un módulo intermediario `push-consumer`.


#### C4: seguridad (AC3 a AC6 y triaje X4)

**Resultados de las corridas.** AC3 **PASS** (impacto, D-07 por diseño); AC4a **PASS** (X1 = 0/20); AC4c **PASS** (X1 = 0/20). AC6a **INCOMPLETO**: `ac6.mjs` abortó porque la creación de la orden devolvió HTTP 422, así que no se envió ningún reenvío del webhook y no hay medida de X1. **No se ejecutaron** AC6b, AC6c, AC5a, AC5b ni AC5c (declarado): por tanto **la guarda de reenvío HMAC y el limitador por IP no tienen evidencia de corrida en P4**.

**Triaje X4 (SAST, SCA, DAST).** Fuente: corrida de GitHub 50421509030 (commit `fda97bf`; Semgrep, `npm audit`, ZAP baseline de web y gateway). **Trivy (imagen orders/gateway, fs/config) falló en esa corrida** con un error de la herramienta ("unable to write results: failed to create output"): no hay resultados de Trivy y no se triaron. Regla de la sección 3: un candidato es CONFIRMADO solo con un exploit reproducible; si no, FALSO POSITIVO o NO CONFIRMADO con justificación concreta. No se ejecutó ningún exploit de escáner contra `dev`, por lo que ningún candidato de escáner queda CONFIRMADO. Se listan los hallazgos alta/crítica y el SAST de gateway/orders; el resto de los conteos (medium de `npm audit`, ZAP web medium/low/info, ZAP gateway low/info) no se triaron individualmente.

| id | herramienta | regla / CVE | severidad | ubicación | veredicto | justificación o exploit |
|---|---|---|---|---|---|---|
| CAND-001 | Semgrep | `hardcoded_secrets.node_secret` | alta | `services/gateway/src/config/gateway-config.ts:31` | FALSO POSITIVO | La línea es la guarda que **rechaza** `AUTH_SECRET` ausente, de menos de 32 bytes o igual a `change-me`; no contiene un secreto. El valor real viene de Secret Manager (`infra/envs/dev/services.tf:57`). |
| CAND-002 | Semgrep | `hardcoded_secrets.node_username` | media | `services/gateway/src/auth/login.service.ts:13` | FALSO POSITIVO | Es `AFORO_USER_NAMESPACE`, un UUID público de espacio de nombres para derivar IDs de usuario (UUID v5) en el login simulado (D-06); no es una credencial. |
| CAND-006 | Semgrep | `hardcoded_secrets.node_secret` | alta | `apps/web/mock-server/server.mjs:29` | FALSO POSITIVO | `JWT_SECRET = 'aforo-mock-dev-secret'` está en el servidor simulado de desarrollo local, que no se empaqueta ni se despliega en Cloud Run. |
| CAND-003 | npm audit | GHSA-ghv9-86vm-4v8m, -m6qr-m48x-3xhh, -w3gc-668g-rf8f | crítica | `cross-spawn` 7.0.6 (transitiva) | NO CONFIRMADO | Paquete de herramientas de build y scripts; no se encontró ruta pública que lo invoque con entrada del usuario. Sin exploit; actualizar. |
| CAND-004 | npm audit | 9 GHSA de `next` (p. ej. GHSA-2464-fhr4-w9xw) | crítica | `next` 16.3.8 (directa, `apps/web/package.json:26`) | NO CONFIRMADO | La app SSR es pública, así que **la ruta es alcanzable**; no se ejecutó ni se identificó un exploit contra `dev` y no se contrastó cada GHSA con las funciones usadas. Es el candidato prioritario: actualizar `next`. |
| CAND-005 | npm audit | vía `multer` | alta | `@nestjs/platform-express` (directa, `services/orders/package.json:23`) | NO CONFIRMADO | Ni `services/`, `packages/` ni `apps/web/src` usan `FileInterceptor`, `FilesInterceptor` ni `multer`: la ruta vulnerable (carga multipart) no existe. Orders además es interno (IAM de Cloud Run). |
| CAND-009 | npm audit | GHSA-q7qp-rjg7-q26m | alta | `multer` 2.4.0 (transitiva) | NO CONFIRMADO | Mismo argumento que CAND-005: no hay manejador multipart en el código. |
| CAND-007 | npm audit | GHSA-27r3-jxmh-p828 | alta | `body-parser` 2.3.0 (transitiva) | NO CONFIRMADO | Solo orders usa Express, servicio interno detrás de IAM; el gateway público usa Fastify. Sin exploit; actualizar. |
| CAND-008 | npm audit | 8 GHSA de `fastify` (p. ej. GHSA-w2qp-rph6-63g4) | alta | `fastify` ^5.0.0 (directa, `services/gateway/package.json:22`) | NO CONFIRMADO | El gateway es público y usa Fastify, así que la ruta es alcanzable; sin exploit ejecutado ni verificación de las condiciones de cada GHSA. Actualizar. |
| D-07 | lectura de código | `X-Queue-Pass` no verificado | alta | `services/gateway/src/orders/orders-proxy.controller.ts:87-91`; inventory | CONFIRMADO (por diseño) | Conocido (DEF-05 de la Entrega 3; "Known, deliberate gaps" de `CLAUDE.md`), **no nuevo**. Reproducible leyendo el código (el pase se copia y no se valida) y con `POST /api/v1/orders` sin pase; es la base de AC3. |
| CI-01 | configuración (IAM + WIF) | `github-ci` con `roles/owner`; confianza solo por repositorio | crítica | proyecto `aforo-teamf`; proveedor WIF `aforo-repo` | CONFIRMADO (configuración) | Reproducible sin explotar: `gcloud projects get-iam-policy aforo-teamf` (la SA `github-ci` tiene `roles/owner`) y `gcloud iam workload-identity-pools providers describe aforo-repo --workload-identity-pool github --location global` (condición `assertion.repository == 'Arquitectura-en-la-Nube-2026/aforo'`, sin rama, ref ni workflow). Impacto: cualquier workflow de cualquier rama o PR del repositorio obtiene Owner del proyecto. Recomendación: SA de CI con mínimo privilegio y condición sobre `ref` y `workflow_ref`. No se explotó. |

**Veredicto X4.** El umbral (`thresholds.json`, C4.X4, ratio == 1) exige que cada hallazgo triado tenga veredicto justificado y que CONFIRMADO exista solo con exploit reproducible. Los 9 candidatos más D-07 y CI-01 tienen veredicto con justificación (11/11 = 1,0): **cumple en la letra**, con tres salvedades. (1) Ningún candidato de escáner se confirmó porque no se corrió exploit alguno; los seis NO CONFIRMADO no son falsos positivos probados, y CAND-004 y CAND-008 son alcanzables desde rutas públicas. (2) D-07 y CI-01 se confirman por lectura de código y de configuración, no por exploit en ejecución. (3) Trivy no produjo resultados: el alcance de X4 no incluye CVEs de imagen ni de IaC.

**Revela / Decisión que fuerza.** C4 revela que la superficie explotada en ejecución es pequeña (AC4a y AC4c con 0/20), pero que el control de abuso de la sala de espera depende de D-07 y de un limitador sin evidencia de corrida, y que el riesgo mayor está en CI: una cuenta con Owner alcanzable desde cualquier rama. Fuerza a (a) reducir `github-ci` a mínimo privilegio y condicionar el WIF a `ref` y `workflow_ref`, (b) actualizar `next` y `fastify` y repetir el escaneo con Trivy corregido, (c) decidir si D-07 (verificar el pase) entra en el alcance y (d) completar AC5 y AC6b/c.

## 6. Tácticas y reverificación

| Escenario | Primer veredicto | Diagnóstico | Táctica (categoría, patrón) | Veredicto después | Costo de la táctica |
|---|---|---|---|---|---|
| C1-P | FAIL, M1 = 603 ms | `createTask` síncrono (~170 ms por 201 en N) y cola del pool de 2 conexiones | T(C1): keep-alive HTTPS + token precargado para `createTask`; `DB_POOL_MAX` 2 a 6 con `max_instances` 3 a 1 (reducir sobrecarga + aumentar recursos) | **FAIL**, M1 = 1.304 ms (`c1-p-t2-r1..r3`: 1.184 / 1.497 / 1.304) frente al control del mismo día 1.301 ms (`c1-p-ctl-r1`, **n = 1**) | inventory pasa a una sola instancia: punto único de fallo y sin margen horizontal sobre 80 peticiones concurrentes; nuevas esperas `Lock transactionid` en la fila caliente del sector |
| C1-P100 | FAIL, M1 = 410 ms | igual | igual | **indicativo** (1 rep, sin control del mismo día): M1 = 614 ms (`c1-p100-t2-r1`; el job registró FAIL) | igual |
| C2-A (T1) | FAIL (R1 y R4 en cada rep) | orders -> inventory excede su timeout de 2,0 s durante el bloqueo; orders no compensa (DEF-06) | T1 `DEADLINE_PROPAGATION` (propagación de deadline + fail fast, solo la llamada de pago de orders) | **FAIL** x3, sin efecto (`c2-a-t1-r1..r3`: R1 = 63 / 72 / 61, R4 = 22 / 29 / 19; control `c2-a-ctl-r1`: R1 = 59, R4 = 17): no toca la ruta de DEF-06 | latencia por fail fast: presupuesto de 4,5 s por request de pago; sin cambio de estado en la reserva |
| C2-A (T1') | FAIL (R1 y R4 en cada rep) | la reserva se confirma en inventory después de que orders ya respondió 500 | **T1'** (deadline hacia inventory y rollback antes del COMMIT; margen 200 ms; cabecera `X-Request-Deadline`). Disponibilidad: prevenir / recuperar de fallos (timeout + rollback de transacción); la compensación tipo saga en orders queda como patrón candidato | **FAIL**, pero con efecto: `c2-a-t1p-r1..r3` R1 = 4 / 4 / 5, R4 = 1 / 1 / 1; control `c2-a-ctl-r2` (flags apagados, mismo día): R1 = 65, R4 = 4 | comprobación de presupuesto antes del COMMIT y ROLLBACK + 500 INTERNAL al agotarse (421 líneas `deadline_rollback` en A/B); dos flags (`DEADLINE_INTO_INVENTORY`, `DEADLINE_ROLLBACK`); cabecera interna, contratos sin cambio; se descartan reservas que no caben en el margen aunque el comprador habría llegado a tiempo; R3 sin cambio (~2,2 s) |
| C2-B (T1') | FAIL (1 de 3 reps) | carrera de recuperación del pool tras la terminación de conexiones | T1' (T1 sin corridas en B, DEVIATIONS 11.5) | **FAIL** (regla "cualquier rep violada"): `c2-b-t1p-r1..r3` R1 = 2 / 2 / 0, R4 = 1 / 1 / 0; r3 PASS. Base: R1 = 0 / 0 / 49. **Sin control del mismo día para B** | igual; el efecto no es atribuible solo a T1' por la inestabilidad conocida de B (ver 5.3) |
| C2-C | FAIL x3 | huérfanos por falta de compensación; R2/R3 no medibles a 180 s | ninguna definida (candidata: compensación en orders, DEF-06) | no reverificado: C' (360 s) se recortó por tiempo | por definir |
| C2-D | no verificado (indicativa) | fallo del PSP sin evidencia de llegada a la ruta de pago | T1 (fail fast sobre la llamada al PSP) | no reverificado: D' se recortó por tiempo; sigue **no verificado** | por definir |
| C3 (BASE) | FAIL, S1 = 3.284 / 2.697 ms y S6 = 511 / 531 (`c3-base-base-r3`, `r1-x2`) | arranques en frío: el mínimo prewarmed (1 gateway + 1 queue) no absorbe la ola y las solicitudes del minuto 1 las sirven instancias en arranque | T4: subir el mínimo prewarmed y los recursos (aumentar recursos) | **no reverificada** (falta de tiempo; ~30 min por rep) | más instancias siempre encendidas: costo fijo; sin medir |
| C6 | FAIL, I1 = 7 líneas | IAM del inbox y cableado de `dlq-monitor` por consumidor (acoplamiento en infraestructura) | intermediario: módulo `push-consumer` (reducir acoplamiento) | **PASS** con segundo consumidor: I1 = 0, I2 = 0 (ver 5.4) | 6 archivos, +220 / -19, único; duplica lógica de `modules/pubsub-topic`; solo validado sintácticamente |

**Análisis de C1.** El control del viernes (`c1-p-ctl-r1`, una sola rep, flags apagados) dio M1 = 1.301 ms y M2 = 894 ms; con la táctica, M2 baja de 894 ms (control, 1 rep) a 317 ms (mediana de 317 / 325 / 290). Ese M2 sigue siendo mayor que el de la base del jueves (221-267 ms) y muy lejos del de N (11 ms), así que la cola del pool no desaparece. M1 no mejora (1.304 frente a 1.301 ms, dentro del ruido entre reps). La táctica es combinada (keep-alive y pool 6 con instancia única en un solo flag): sus efectos no son separables. Con esta evidencia no se distingue si el keep-alive no actuó o si su efecto quedó compensado por el cambio de pool. Con 6 conexiones sobre la misma fila caliente aparecen esperas `Lock transactionid` (11 muestras en las primeras corridas con T(C1), decisión C-34; ~1 por corrida en la base): **el trade-off observado**, previsto en el diagnóstico. La próxima táctica candidata, **no ejecutada**, es programar la expiración por el outbox tras el commit (fuera de la ruta crítica); requiere una decisión de diseño. El veredicto se emite contra el control del mismo día y no contra el 603 ms del jueves, porque el control derivó de 603 a 1.301 ms entre jueves y viernes (probablemente por el entorno, p. ej. latencia de Cloud Tasks o falta de condicionamiento): amenaza a la validez.

**Análisis de C2.** Los FAIL de A, C y D (D no verificado, mismo patrón observado) comparten el mecanismo de DEF-06: la reserva se confirma en inventory después de que orders ya respondió 500. T1 solo acota la llamada de pago y no toca esa ruta; sus tres reps de A fallan como la base y el control: es un **resultado negativo**. T1' es efectiva pero insuficiente: frente a `c2-a-ctl-r2` (R1 = 65, R4 = 4), A con T1' deja 4 / 4 / 5 huérfanos y R4 = 1 en cada rep; el agregado sigue siendo FAIL porque el umbral es 0 y se exige en cada rep. B con T1' queda en R1 = 2 / 2 / 0 (r3 PASS), también FAIL agregado. R2 (~10,8 s en A) y R3 (~2,2 s) no cambian. El margen de 200 ms **no se ajustó** y no se repitió ninguna corrida.

**¿R4 = 1 es el mismo residual?** Sí. R4 suma, tras la recuperación, sobreventa, compradores con más de una reserva ACTIVE, órdenes PENDING_PAYMENT sin reserva y los 409 `ACTIVE_RESERVATION_EXISTS` contra el mismo comprador en la población `pr`. En todas las corridas con T1' el `oracle.json` muestra sobreventa = 0, compradores con múltiples reservas = 0 y órdenes sin reserva = 0; el R4 es exclusivamente `selfConflictPr.activeReservationExists` y coincide con los huérfanos de la población `pr` (A r1..r3: 1 / 1 / 1; B r1 y r2: 1 / 1; control: 4 y 4). Una reserva cuyo COMMIT termina entre la comprobación de presupuesto y el retorno de la respuesta por la red (más el margen de 200 ms) queda ACTIVE cuando orders ya respondió 500; el reintento recibe 409 sobre su propia reserva. Los huérfanos de `pa` (A: 3 / 3 / 4; B: 1 / 1) son el mismo residual sin reintento. Es una inferencia a partir de los conteos y de la definición de la medida: no se instrumentó el instante del COMMIT frente al límite.

## 7. Hallazgos y limitaciones

### 7.1 Defectos encontrados

- **DEF-06 (candidato **CONFIRMADO**, severidad Mayor): reservas ACTIVE sin orden hasta el TTL.** Si orders agota su timeout de 2,0 s hacia inventory (o recibe un 5xx), responde 500 pero inventory completa después la reserva y orders nunca la libera: `createOrder` (`services/orders/src/orders/orders.service.ts`) no tiene compensación y `services/orders/src` no contiene llamada de liberación. Las reservas quedan ACTIVE sin orden hasta que vence el TTL de 480 s, retienen hasta 26 % de la capacidad (1.037 de 4.000 asientos en `c2-c-base-r2`; 1.281 de 5.300 en `c2-d-base-r1`) y no producen sobreventa. Evidencia: el número de huérfanos de la población `pa` es igual al de peticiones `pa` con 500 en orders y 201 en inventory (1, 392, 204, 453) en `c2-d-base-r1` y `c2-c-base-r1..r3`; la lectura se hizo antes del primer `expires_at`. El mismo patrón aparece con un bloqueo de fila de 5 s sin reemplazo de revisión (`c2-a-base-r1..r3`, `c2-a-ctl-r1`). **Residual tras T1':** los huérfanos de A bajan de 65 a 4-5 por rep frente al control del mismo día y los de B a 0-2, pero no a 0: queda la ventana entre la comprobación de presupuesto y el COMMIT más el retorno por la red. Cerrarla exige compensación en orders (candidata, no ejecutada). Análisis completo: [`def-06.md`](def-06.md).
- **CI-01 (CONFIRMADO, configuración, severidad Crítica): `github-ci` con `roles/owner` y confianza WIF solo por repositorio.** Cualquier workflow de cualquier rama o PR del repositorio puede obtener Owner de `aforo-teamf`. Reproducible con `gcloud projects get-iam-policy aforo-teamf` y `gcloud iam workload-identity-pools providers describe aforo-repo --workload-identity-pool github --location global`. No se explotó. Recomendación: mínimo privilegio y condición sobre `ref` y `workflow_ref`.
- **D-07 (CONFIRMADO por diseño, conocido, no nuevo; DEF-05 de la Entrega 3): el pase de cola se reenvía y nunca se verifica.** `POST /api/v1/orders` sin pase reserva igual; es la base de AC3.
- **Usuarios QA en `cloudsqlsuperuser`**: `qa_reader` y `p4_injector`, creados por la API de Cloud SQL, son miembros de `cloudsqlsuperuser`; privilegio mayor al necesario (`results/findings-notes.md`). Sin efecto sobre las medidas.
- **Condición de carrera en `make deploy`** (hallazgo de C5, DEVIATIONS 11.6): lista la corrida del dispatch 5 s después de `gh workflow run` y puede observar la corrida anterior; está en `main` y no se corrigió en la ventana.
- **Arranques en frío en C3 (Mayor):** FAIL de S1 y S6 en las dos reps válidas; el prewarm de 1 + 1 instancias no cubre la ola base (ver 5.4). Táctica T4 candidata, no reverificada.
- **Defecto de procedimiento del RUNBOOK (C3):** el enfriamiento `gcloud run services update <svc> --min-instances=0` crea una revisión nueva en cada llamada; la instancia nueva más la vieja suman 2 > mín. 1 y dejó r1 y r2 INCONCLUSIVE (DEVIATIONS 11.9). Desde r3 se espera sin actualizar el servicio.
- **Defecto de la herramienta (corregido):** `accessToken()` de `lib/gcp.mjs` cacheaba un token por proceso y vencía en mitad de una corrida de ~20 min (401 en Monitoring, S5 y S6 nulos en r1); ahora se renueva cada 4 min (DEVIATIONS 11.8).
- **Inestabilidad de B:** ver 5.3.
- **Inventory degrada a 3,5-9 s de p50 bajo la carga de C2-C/D:** la causa raíz (reintentos de `pr`, 2 conexiones por instancia, fila caliente con esperas `transactionid`) no quedó aislada; investigar antes de cualquier táctica.

### 7.2 Limitaciones y conclusiones que no se sostendrían en producción

| Limitación | Razón |
|---|---|
| **Entorno `dev` de una región y `db-f1-micro`** (`max_connections=25`) | Los FAIL de C1 y la degradación de inventory son límites de esta configuración; producción tendría otro nivel de base de datos y más instancias. |
| **Pasarela de pago simulada** | R5/R6 y el comportamiento ante un PSP real (latencias, idempotencia) no están medidos. |
| **C1-F no es arranque en frío** | Con el scheduler de housekeeping siempre hay una instancia (ADR-0002); no hay evidencia de latencia de arranque en frío. |
| **Validez interna (ver 5 y 6)** | Control de C1 con **n = 1** y deriva de 603 a 1.301 ms entre jueves y viernes: el efecto de T(C1) solo es comparable con el control del mismo día, y es una táctica combinada no separable. C2-C: R2 y R3 no medibles (~190 s de reemplazo frente a 180 s; C' se recortó). C2-D no verificado (1 rep, indicativa; D' se recortó). Usuarios QA con más privilegio que el necesario, sin efecto en las cifras. |
| **Tamaño de muestra** | Tres reps por variante, K con un nivel, F con una rep válida, P100 con táctica y C2-D con una rep: esas cifras son indicativas, no veredictos. |
| **T1' con margen no ajustado y sin repetir** | El margen de 200 ms es el inicial; la reducción de huérfanos (65 a 4-5 en A) es una observación de tres reps contra un control de una rep (`c2-a-ctl-r2`); B no tiene control del mismo día. |
| **C5 r1..r3 con rollback a revisión equivocada** | El veredicto de C5 (PASS 3/3) se calcula solo sobre r4..r6; D4 (33 min) se midió en una sola ejecución de `make deploy-all`. |
| **C3 con compuerta GATE-B y limitador sin verificar** | El generador salió por 23 IP frente a las 100 requeridas y recibió 1.706 x 429; por eso `RATE_LIMIT_QUEUE_PER_MIN` se subió a 6.000 durante C3 (amenaza a la validez: la sala de espera se midió sin el limitador por IP). Con AC5 recortado, **el limitador por IP no se verifica en ninguna parte de P4**. |
| **C3 con n = 2 válidas, FLASH y C3P no ejecutadas** | r1 y r2 INCONCLUSIVE por procedimiento (11.8, 11.9); el FAIL se apoya en r3 y r1-x2 y r2-x2 (3 reps válidas en FAIL). La táctica T4 no se reverificó. |
| **Regresión de P3 sin capa UI** | De los 11 fallos, 8 son de UI por falta del navegador en el portátil del operador y la repetición parcial (6 de 11) no se analizó; la capa UI no está verificada con las tácticas activas. |
| **C6 de diseño, asistido por IA, sin aplicar** | I3 no ejecutada; I5 solo con Firestore simulado; Terraform solo validado sintácticamente; esfuerzo no comparable con horas humanas; fuera de `main`. |
| **Sin fallos combinados ni de latencia entre servicios; generador en la misma nube** | Cada FLT se inyecta solo; la red del generador al gateway no representa clientes reales. |
| **Pase de cola sin verificar (D-07), login simulado (D-06)** | Los caminos de seguridad y de sala de espera no equivalen a producción. |
| **Reverificación cruzada de tácticas (PD4 3.4)** | Cada táctica se reverificó solo en su escenario (T(C1) en C1, T1 y T1' en C2, intermediario en C6). **No se hizo** la reverificación cruzada de T(C1) (instancia única) sobre C2, C3 y C5, ni la de T1' sobre C1; se argumenta en "Trade-offs combinados" y la regresión de P3 solo cubre el conjunto activado a la vez. |
| **Trivy sin resultados y C4 incompleto** | Trivy (imagen orders/gateway, fs/config) falló en la corrida 50421509030 con "unable to write results: failed to create output": no hay triaje de CVEs de imagen ni de IaC. AC6a quedó INCOMPLETO (HTTP 422 al crear la orden) y AC6b/c y AC5a/b/c no se ejecutaron: la guarda HMAC y el limitador por IP no tienen evidencia de P4. Ningún candidato de escáner se confirmó con exploit. |
| **Costo real y resto de limitaciones (contador fragmentado no implementado)** | El entorno estuvo arriba el viernes 05:30-13:34 y 14:29-20:25 (apagado verificado a las 20:25: Cloud SQL NEVER, sin Memorystore). Costo estimado < US$5 (Cloud SQL db-f1-micro + Memorystore + jobs de Cloud Run) **[ESTIMACIÓN]**, no medido en facturación. Hubo cortes de conectividad con GitHub (se reintentó el push de evidencia) y fallos del operador ya listados en DEVIATIONS. |
