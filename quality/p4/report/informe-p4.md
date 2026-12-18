# Informe P4: verificación de calidad a nivel de sistema (Aforo, Equipo F)

> **Borrador (jueves 17-dic, noche).** Secciones 1 a 4 completas; sección 5 con C1 completo; C2 a C6 y secciones 6 y 7 pendientes (viernes 18-dic).
> **Estructura:** no se encontró el texto de PD4 §4.1 en el repositorio (solo la mención "7 secciones de PD4 §4.1" en `quality/p4/tasks/david.md`, sin nombres). Se usa la estructura de reserva: 1 Contexto y objetivo, 2 Sistema bajo prueba, 3 Escenarios de calidad y umbrales, 4 Método, 5 Resultados, 6 Tácticas y reverificación, 7 Conclusiones y trade-offs. **Debe contrastarse con el enunciado antes de entregar.**
> Los IDs de corrida, de medida y los identificadores de código se mantienen tal cual. Todas las cifras salen de `quality/p4/evidence/<run-id>/` (tablas en [`tablas-evidencia.md`](tablas-evidencia.md), generadas por `gen-tables.mjs`).

## 1. Contexto y objetivo

Aforo es una plataforma de venta de entradas. La Entrega 4 implementa un camino feliz de compra (login, catálogo, sala de espera, reserva, pago simulado, orden pagada) desplegado en GCP (`aforo-teamf`, `southamerica-east1`). Este informe verifica **seis escenarios de calidad (C1 a C6) contra el sistema desplegado**, no contra un modelo: la entrada de los estímulos es el gateway público (`/api/v1`) con breaker, idempotencia y rate limit activos, salvo en C5 y C6, que son de tiempo de diseño y trabajan sobre el pipeline de despliegue y el código.

Objetivo: obtener, para cada escenario, un veredicto PASS/FAIL contra umbrales fijados **antes** de medir, diagnosticar cada FAIL con la evidencia, aplicar la táctica decidida de antemano y reverificar. Las cifras con origen en una suposición se marcan `[ASSUMPTION]` y no se presentan como hallazgos.

## 2. Sistema bajo prueba

Cinco servicios NestJS (gateway, catalog, queue, orders, inventory) y una app Next.js en Cloud Run; dos funciones (`prewarmer`, `dlq-monitor`) y un mock de pasarela de pago con inyección de fallos; Pub/Sub, Cloud Tasks, Cloud Scheduler, Cloud SQL (PostgreSQL) y Memorystore Redis (solo encendido durante ventanas de prueba). Ningún servicio lee la base de otro; los eventos salen por outbox transaccional.

Configuración medida (registrada en `env.json` de cada corrida, p. ej. `c1-p-base-r1`):

| Elemento | Valor en `dev` |
|---|---|
| Gateway | concurrencia 80, máx. 3 instancias, `RATE_LIMIT_QUEUE_PER_MIN=60`, `RATE_LIMIT_DEFAULT_PER_MIN=600` |
| Orders | máx. 1 instancia (breaker en memoria, ADR-0005) |
| Inventory | máx. 3 instancias, `DB_POOL_MAX=2` por instancia |
| Cloud SQL | `db-f1-micro`, `max_connections=25` |
| Generador de carga | Cloud Run Job `aforo-p4-runner`, k6 0.55.0; CPU del generador <= 70 % exigida |

Limitaciones deliberadas del prototipo que afectan a lo medido: el pase de cola (`X-Queue-Pass`) se reenvía pero no se verifica (D-07); el login es simulado (HS256 sin contraseña, D-06); el trabajo periódico va en `/internal/v1/housekeeping` (ADR-0002), por lo que **ningún servicio llega a cero instancias** mientras el scheduler está activo.

## 3. Escenarios de calidad y umbrales

Seis escenarios, un atributo cada uno. Umbrales congelados en `quality/p4/thresholds.json` y etiquetados `p4-thresholds` (commit `f0f861f`) antes de la primera corrida medida. La única excepción pactada es `C1.M6.value`, fijada en su propio commit (`2e23a64`) tras C1-N y antes de C1-P. Cada umbral lleva su fuente: `REPO` (documento del repositorio), `THEORY`, `MEASURED` o `ASSUMPTION`.

| ID | Atributo | Enfoque | Medida principal (umbral, fuente) | Táctica si falla |
|---|---|---|---|---|
| C1 | Desempeño / escalabilidad de la reserva en la apertura | carga + búsqueda de límite + variación | M1 p95 de inventory (201) <= 300 ms [REPO E-02]; M3 sobreventa = 0; M4 errores de pool = 0 | aumentar recursos según diagnóstico |
| C2 | Fiabilidad ante fallos reales bajo carga | inyección de fallos FLT-01..04 | R1 huérfanos = 0 a +60 s; R2 recuperación <= 60 s [REPO E-03]; R3 máx. por request <= 5,0 s [ASSUMPTION] | T1 propagación de deadline + fail fast |
| C3 | Escalabilidad / elasticidad de la sala de espera | carga + límite | S1 join p95 <= 2 s [REPO E-01]; S2 5xx = 0; S3 forma de degradación | T4 aumentar recursos (config) |
| C4 | Seguridad: controles de comportamiento desconocido | explotación de debilidades + SAST/SCA/DAST | X1 exploits/intentos = 0/20 por caso de abuso [E-08] | táctica fijada por caso de abuso |
| C5 | Desplegabilidad bajo carga | prueba de cambio + sonda de carga | D1 requests fallidos en rollout y rollback = 0 [D-19] | warm-before-shift + cambio gradual |
| C6 | Integrabilidad de un nuevo consumidor de `OrderPaid` | prueba de cambio | I1 líneas cambiadas fuera del nuevo elemento = 0 | intermediario (`@aforo/common/envelope`) |

**C1 en detalle** (el único con resultados en este borrador). Estímulo: `POST /api/v1/orders` en pulsos de 500 llegadas cada 5 s (tamaño de lote de admisión de la sala de espera), con jitter de 0 a 3 s, sobre un evento nuevo de 2.000 asientos. Variantes: **N** nominal (20 it/s), **P** pulsada (4 pulsos de 500, veredicto principal), **P100** igual con 100 asientos (M3 confirmatoria), **K** búsqueda de la rodilla (niveles de pulso 100/250/500/750; exploratoria), **F** apertura "en frío" (reporte), **R** recuperación (reporte). Regla de veredicto: PASS si y solo si M1 <= 300 ms, M3 = 0 y M4 = 0 (mediana de r1..r3; M3 y M4 en cada rep). M6 (p95 de entrada medido por k6) <= 2 x mediana del p95 de C1-N es medida secundaria [ASSUMPTION].

## 4. Método

### 4.1 Diseño experimental

- **Reps:** por variante, una calibración, una corrida de condicionamiento `r0` (se conserva y se descarta) y tres reps contadas `r1..r3`; el veredicto del escenario es la **mediana** de las reps válidas y las medidas de integridad (M3, M4, huérfanos, consistencia) se exigen en **cada** rep.
- **Un evento nuevo por corrida** (`p4-<run-id>`), con precheck del oráculo (0 bloqueos, 0 reservas ACTIVE, conexiones por usuario) y espera de independencia entre reps: el job espera, solo con consulta a BD y antes de cualquier carga, a que no expire ninguna reserva ACTIVE en 10 minutos (TTL de 480 s). Es una desviación respecto a la letra del plan (DEVIATIONS 10.9) y alarga las reps seguidas a 8-10 min.
- **Calibración:** antes de las reps contadas, el mismo script con la misma forma de carga mide si el generador es válido: `CAL-PASS` exige CPU del generador <= 70 %, 0 iteraciones descartadas y llegadas = planificadas. Se juzga solo por esa regla, nunca por las medidas de C1. Desviación declarada: la calibración envía las peticiones reales de la variante, no `GET /health/live` (DEVIATIONS 10.5).
- **INCONCLUSIVE** solo por CPU de generador > 70 %, calibración fallida, precheck fallido o digests/config distintos de `env.json`. Las iteraciones descartadas se cuentan como peticiones fallidas, nunca como causa de INCONCLUSIVE.
- **Cobertura mínima válida** adoptada el jueves 08:15 (DEVIATIONS 2): C1-K con dos niveles exploratorios de una corrida cada uno (se ejecutó uno, ver 5.1), C1-R y C2-D de una sola rep indicativa.

### 4.2 Entorno

Entorno `dev` único, encendido solo en ventanas (jueves 06:00-20:45 para corridas medidas, viernes 05:45-13:45 para tácticas y reverificación) y apagado con `make p4-down`. Imágenes inmutables desplegadas por digest; `p4-check` registra en `env.json` los digests servidos, la configuración de Cloud Run, Cloud SQL (nivel, `max_connections`, CPU en t0), Redis y las instancias por servicio en t0, y la corrida es INCONCLUSIVE si difieren. Un solo operador contra GCP; no hay corridas disparadas por miembros vía CI.

### 4.3 Instrumentación

- **Generador:** k6 0.55.0 (llegadas abiertas, `maxVUs` >= llegadas totales), serie normalizada por petición en `series.ndjson`.
- **Servidor:** log de aplicación de inventory (`latencyMs`, ruta `/internal/v1/reservations`) unido a las peticiones medidas por ID de correlación; muestras de `pg_stat_activity` cada 1 s (`activity.ndjson`), con `wait_event`; monitoreo de instancias y peticiones por clase; oráculo SQL (sobreventa, huérfanos, consistencia).
- **Definiciones de medida** (DEVIATIONS 8 y 10, registradas **antes** de la primera corrida contada C1): M1 y M2 son el p95 del `latencyMs` de inventory para 201 y 409 respectivamente (los logs de plataforma no llevan ID de correlación); M1 incluye las peticiones abortadas como valores censurados >= 2.000 ms y una guarda de cobertura anula M1 si faltan líneas de inventory; M4 = (llegadas planificadas - 201 - 409 legítimos) / planificadas, sin redondear; M1 por pulso es solo diagnóstico.
- **Evidencia:** una carpeta por corrida con `run.json`, `env.json`, `metrics.json`, `verdict.txt` y datos crudos; índice en `evidence/INDEX.md` con SHA de git, SHA de `thresholds.json` y ejecución del job. Todo se versiona; ninguna cifra de este informe se tomó de otra fuente.
- **Autoría y revisión:** scripts y extractores los produjo Claude Code por Julián (DEVIATIONS 1), con revisión independiente del oráculo de cada escenario antes de su primera corrida medida, o marcada `pre-review`; un defecto de extractor se corrige y se re-extrae de la misma evidencia, y un defecto de generador vuelve INCONCLUSIVE las reps afectadas. Un umbral nunca se cambia ni un oráculo se relaja tras ver un resultado.

### 4.4 Amenazas a la validez

| Amenaza | Qué pasó | Efecto sobre las conclusiones |
|---|---|---|
| **C1-F no es un veredicto de arranque en frío** (DEVIATIONS 10.6) | Con el scheduler de housekeeping siempre hay una instancia (ADR-0002); no se puede llegar a cero. Toda C1-F se etiqueta "warm open". `c1-f-base-r1` se anuló: corrió antes de las correcciones y sin calibración válida (DEVIATIONS 6). | C1-F solo informa de una apertura con instancias calientes; no hay evidencia de latencia de arranque en frío. |
| **Usuarios QA en `cloudsqlsuperuser`** (`results/findings-notes.md`) | `qa_reader` y `p4_injector` se crean por la API de Cloud SQL y la plataforma los hace miembros de `cloudsqlsuperuser`. | Los instrumentos de lectura tienen más privilegio del necesario; es un hallazgo de seguridad del entorno de prueba, sin efecto sobre las medidas de C1. |
| **ZAP solapado anuló `c1-n-cal-r2`** (DEVIATIONS 12, 15:10) | Un escaneo externo de ZAP coincidió con la calibración (14:59-15:03). Pasó (`CAL-PASS`, CPU 3,8 %) pero se invalidó; se repitió como `c1-n-cal-r3`. | Las reps de C1-N usan `c1-n-cal-r3`. Ninguna otra corrida se solapó con el escaneo. |
| **Calentamiento tras el prime** (DEVIATIONS 12, 14:26) | `c1-p-cal-r1` falló (5 iteraciones descartadas): el `warm_up` arrancaba a la vez que el `prime` de 2.000 VUs (CPU 79 %). Se movió el inicio del `warm_up` a t = 10 s; las medidas empiezan en 40 s. | Solo cambia la mecánica del script; formas, tasas y cantidades del estímulo medido no cambiaron. `c1-p-cal-r1` queda como CAL-FAIL en el índice. |
| **Espera de independencia entre reps** (DEVIATIONS 10.9) | Cada rep espera ~8-10 min a que expiren las reservas de la anterior, dentro del job. | Elimina el arrastre de reservas entre reps; cuesta tiempo de ventana (una de las razones de que C1-R no cupiera, DEVIATIONS 12). |
| **Población codificada en el ID de correlación** (DEVIATIONS 11.1) | Los servicios aceptan solo UUID v4; la población (reintenta/abandona) viaja en los 4 caracteres siguientes al prefijo del ID. | Aplica a C2; las discrepancias ID/serie se cuentan (`cidPopulationMismatch`). |
| **Ventana de umbrales** | El SHA de `thresholds.json` cambia entre C1-N (`aa30a5d9`) y C1-P (`3f0ec388`) únicamente por el commit de `C1.M6.value`, previsto en el propio archivo. | Sin efecto; ningún otro valor cambió. |
| **Tamaño de muestra** | Tres reps contadas por variante; K con un solo nivel y una sola corrida; F con una rep válida. | Medianas de tres valores; las cifras de K, F y R son indicativas, no veredictos. |
| **Entorno de una sola región y tamaño `db-f1-micro`** | Los resultados valen para esta configuración de `dev`, no para producción. | Los FAIL de C1 se interpretan como límite de esta configuración. |

## 5. Resultados

Fuente de todas las cifras: `quality/p4/evidence/<run-id>/{metrics.json,verdict.txt}`, tabla completa en [`tablas-evidencia.md`](tablas-evidencia.md). Las cifras de este borrador se verificaron contra esos archivos (sin discrepancias).

### 5.1 C1: reserva en la apertura (completo)

| Variante | Veredicto | M1 mediana (ms) | M1 por rep r1/r2/r3 | M3 | M4 | M6 mediana (ms) | Corridas |
|---|---|---|---|---|---|---|---|
| N nominal | **PASS** | 180 (<= 300) | 180 / 192 / 151 | 0 | 0 | 306,857 | `c1-n-base-r1..r3` (r0 descartada: `c1-n-base-r0`) |
| P pulsada | **FAIL** | 603 (<= 300) | 603 / 552 / 634 | 0 | 0 | 1.481,891 (<= 613,714 FAIL) | `c1-p-base-r1..r3` |
| P100 | **FAIL** | 410 (<= 300) | 451 / 410 / 310 | 0 | 0 | 745,827 (<= 613,714 FAIL) | `c1-p100-base-r1..r3` |
| K250 | REPORT | 196 (p95) | una corrida | 0 | 0 | 309,83 | `c1-k-k250-r1` |
| F "warm open" | REPORT | 704 (p95) | una corrida válida | 0 | 0,001 | 1.718,193 | `c1-f-base-r2` |

- **`C1.M6` = 613,714 ms**: 2 x la mediana (306,857 ms) de los p95 de entrada de C1-N r1..r3 (326,741 / 306,857 / 292,286), fijado en el commit `2e23a64` antes de C1-P. M6 es secundaria; no entra en el veredicto de M1, M3, M4.
- **Integridad:** M3 (sobreventa) = 0 y M4 = 0 en todas las reps contadas de N, P y P100, incluida la de 100 asientos (P100, la medida confirmatoria de M3). El sistema es **correcto bajo carga pero no cumple la latencia** en pulsos de 500.
- **Rodilla:** M1 pasa de 180 ms (N) a 196 ms (K250, `c1-k-k250-r1`) y salta a 603 ms con pulsos de 500 (P). La rodilla está entre 250 y 500 llegadas por pulso (un solo nivel de K medido; no se midió 100 ni 750, DEVIATIONS 12).
- **Latencia de las respuestas 409 (M2):** 11-12 ms en N, 221-267 ms en P (`c1-p-base-r1..r3`), 42-247 ms en P100. Las respuestas baratas se encarecen bajo ráfaga, señal de espera previa a la lógica de negocio.
- **C1-F:** `c1-f-base-r2`, M1 704 ms, M4 0,001 (2 respuestas 500 de inventory en 2.000 llegadas). Es una apertura con instancias calientes; **no** es un veredicto de arranque en frío (4.4).
- **No ejecutado:** C1-R (no cupió en la ventana, DEVIATIONS 12, 20:32) y el segundo nivel de C1-K.

**Diagnóstico (decisión C-24, solo con evidencia).** La latencia de inventory cubre toda la petición: la transacción más la llamada síncrona a Cloud Tasks (`createTask`, programación de expiración) tras el commit; el camino 409 no la tiene. En N, el p95 de 201 es 180-192 ms y el de 409 es 11 ms, de modo que ~170 ms de un 201 son `createTask`, no la base de datos. En P y P100 inventory nunca escaló (1 instancia activa, ~80 peticiones concurrentes = concurrencia del contenedor) y usó **como máximo 2 conexiones de BD** (`DB_POOL_MAX=2`); las esperas de BD son casi todas `idle in transaction / ClientRead` (viajes de ida y vuelta de la app), sin saturación de CPU ni de bloqueos en Cloud SQL. El recurso saturado es la ruta crítica de la instancia de inventory: (1) la cola para el pool de 2 conexiones (el p95 de 409 sube de 11 a 221 ms sin esperas del lado de BD, ~200 ms) y (2) el `createTask` síncrono bajo ráfaga de ~80 llamadas desde una instancia con CPU por petición (~350 ms extra en P y P100); (2) es el término mayor, aunque no se puede separar la latencia de la API de Cloud Tasks de la sobrecarga local de TLS/CPU sin una corrida adicional.

### 5.2 C2 a C6

| Escenario | Estado | Qué contendrá |
|---|---|---|
| C2 fiabilidad (A: FLT-01, B: FLT-02, C: FLT-03, D: FLT-04) | pendiente (viernes 18-dic) | Tabla por variante con R1 (huérfanos por población), R2 (recuperación), R3 (máx. por request), R4 (consistencia posterior), R5/R6 en D (breaker y doble cobro); corridas y veredicto por mediana de r1..r3; diagnóstico de cada FAIL |
| C3 sala de espera (BASE, FLASH, C3P) | pendiente (viernes 18-dic) | S1 a S6 con la forma de degradación, causas de no-admisión, resultado de la compuerta del rate limit por IP y decisión C3/C3' |
| C4 seguridad (AC3 a AC6) | pendiente (viernes 18-dic) | X1 por caso de abuso (N = 20), X2 (trazabilidad en logs), X3 (impacto de AC3, D-07), X4 (triaje de SAST/SCA/DAST con justificación) |
| C5 desplegabilidad | pendiente (viernes 18-dic) | D1 a D4 en rollout y rollback (3 reps), nota de sesgo de D3 hacia PASS, y brecha declarada si #76 no está en `main` |
| C6 integrabilidad | pendiente (viernes 18-dic) | I1 a I5 de la prueba de cambio sobre `functions/ticket-issuance-stub` (líneas fuera del elemento, pruebas existentes tocadas, latencia de extremo a extremo con 3 pagos reales, esfuerzo) |

## 6. Tácticas y reverificación

*Pendiente (viernes 18-dic).* Contendrá, por cada escenario con FAIL medido, la táctica aplicada detrás de su flag (por defecto, comportamiento actual), el cambio concreto y su justificación, y la reverificación con control previo (todos los flags apagados) y mismas reps y umbrales que la corrida base:

- **C1 (T_C1, propuesta A de la decisión C-24):** cliente HTTPS con keep-alive y token precargado para `createTask`, y `DB_POOL_MAX` 2 a 6 con `max_instances` 3 a 1 mientras el flag esté activo (mismo presupuesto de 6 conexiones, ADR-0005). Esperado: M1 de P en torno a 250-300 ms (el cumplimiento es probable pero no seguro) y de P100 en torno a 200 ms. Trade-off: inventory pasa a una sola instancia, sin margen horizontal sobre 80 peticiones concurrentes y con punto único de fallo; queda registrado como costo. La alternativa C (quitar `createTask` por reserva) se descartó por cambiar el mecanismo de expiración bajo prueba.
- **C2 (T1):** propagación de deadline y fail fast.
- **C3, C4, C5, C6:** solo si hay FAIL medido, con la táctica fijada de antemano (README §1); lo demás se reporta como recomendación.
- Regresión de P3 y combinación de configuraciones.

## 7. Conclusiones y trade-offs

*Pendiente (viernes 18-dic).* Contendrá: resumen de veredictos por escenario con las reglas de agregación; qué quedó verificado y qué no (brechas declaradas: C1-R, segundo nivel de K, C1-F sin arranque en frío); trade-offs de cada táctica (costo, redundancia, riesgo residual); límites de generalización a producción; y recomendaciones que quedan fuera de alcance (contador fragmentado, verificación del pase de cola).
