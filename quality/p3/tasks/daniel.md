# P3 — TC-F3-07, journal de FR-16, §3, EXP-A y presentación · Daniel (presentador)

**Rama:** `quality/p3-daniel` (desde `origin/quality/p3`) · **PR a:** `quality/p3`, revisor Juan Esteban ·
**Namespace propio:** `dev-daniel` · **Convenciones:** [`../README.md`](../README.md)

## 1. Rol y por qué
FR-16 (circuit breaker) es el único FR cuyo oráculo necesita observar los **mensajes al sistema externo** (la PSP): F3
tiene impacto muy alto y su historial es D1 C5 y E-06 (un cold start del mock reabrió el CB). Y §3 es la base de todo el
diseño: riesgo → funcionalidades → FR con fuente y [A].

## 2. FR y TC propios
| FR | Texto | Fuente | [A] |
|---|---|---|---|
| FR-16 | Tras N fallos (N = 5, contados como **llamadas**) el circuito abre: los intentos siguientes responden 503 sin llamar a la PSP | D-18 | parcial: "llamadas" |

| ID | F | FR (tags) | Técnica | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|---|
| TC-F3-07 | F3 | `@F3 @FR-16 @api @psp @F3-fault @F3-error` | DT (fault=error × PENDING) en serie + oráculo semiautomático | `fault=error`; una orden PENDING de MAIN; M = 8 payment-intents sucesivos (llave nueva cada uno, `X-Correlation-Id` conocido) | todos 503 PAYMENT_UNAVAILABLE; orden sigue PENDING_PAYMENT; **journal**: desde algún intento k, 503 **sin** líneas `POST /payments` en el log del mock; se registra N observado | API | P2-error |

El test escribe `quality/reports/p3/fr16-attempts.json` (por intento: `k`, `correlationId`, `status`, hora ISO) y lo
adjunta al reporte (`testInfo.attach`). Pasa `correlationId` explícito en `api.post(…, { buyer, correlationId })`.

**Procedimiento del journal (oráculo semiautomático).** El mock de pagos es el **sustituto** del sistema externo; su
log de requests es el mismo punto de observación que el journal de WireMock del Lab 3 (la observación incluye los
mensajes a sistemas externos). No se lee nada de orders (donde vive el CB).
1. `node quality/p3/tools/psp-journal.mjs --attempts quality/reports/p3/fr16-attempts.json` corre en **tu máquina**
   con `gcloud logging read` (permiso `logging.viewer`), no en Claude Code ni en CI.
2. Filtro candidato (confirmar en `infra/envs/dev/functions.tf` y `functions/mock-payment-gateway/src/handler.ts`): la
   función se llama `mock-payment-gateway` (Cloud Run functions → `resource.type="cloud_run_revision"
   resource.labels.service_name="mock-payment-gateway"`); cada request deja una línea JSON con `jsonPayload.route`
   (`"POST /payments"`), `jsonPayload.correlationId`, `jsonPayload.status`; ventana = [primer intento − 1 min, último
   + 1 min].
3. Espera la ingesta con reintentos acotados (p. ej. 6 × 10 s, sin `sleep` en `system-tests/`; el script vive en
   `tools/`), cuenta líneas por `correlationId`.
4. **Oráculo**: existe k tal que los intentos ≥ k responden 503 y tienen **0** líneas; N observado = llamadas antes de
   abrir. N ≠ 5, o conteo por intentos en vez de llamadas → problema de requisito (§7.2).
5. **Plan B** si el `correlationId` no se propaga de orders al mock (lo compruebas en G2): contar todas las líneas
   `POST /payments` de la ventana congelada.
6. Escribe `quality/reports/p3/fr16-journal.json` `{verdict, observedN, note}`; el reporter lo suma a la matriz.

**Riesgo HALF_OPEN (validar en el ensayo de P2, jue 19:00).** Tras la fase `timeout` el CB puede quedar abierto; al
pasar a `error`, el primer intento cae en HALF_OPEN y lo reabre con **1** fallo: la serie mediría un N falso. Lo ves en
el journal del ensayo. Si ocurre, David cambia el orden: `timeout` → `none` + calentamiento + `@F3-recover` → `error`
(TC-F3-07 **primero**, luego F3-04 y F3-20) → `none`. La decisión es de David en G2.

## 3. Archivos a crear
- `system-tests/tests/f3-circuit-breaker.api.spec.ts` (TC-F3-07): `api`, `buyer`, `qa.slot('MAIN')`,
  `api.expectProblem`, `testInfo.attach`.
- `quality/p3/tools/psp-journal.mjs` (+ un log de ejemplo en `quality/p3/tools/fixtures/psp-journal-sample.json` para
  probarlo sin gcloud; sin datos reales ni secretos).
- `quality/p3/presentation/index.html` (un solo HTML, estilo de
  `git show origin/quality/p2:quality/p2/presentation/index.html`).

## 4. Convenciones y Definition of Done
- Título con el TC-ID; tags exactos; `// Oracle: FR-16 — …` por aserción; cero sleeps (`npm run lint:p3`); nunca leer
  bases ni logs de los **servicios** del SUT (el log del mock = sustituto externo, permitido solo para FR-16).
- **DoD**: `lint:p3` verde; TC-F3-07 corre en el ensayo de P2 y deja `fr16-attempts.json`; `psp-journal.mjs` probado con
  el log de ejemplo y luego con el real del ensayo; fila completa en la tabla de TC; PR a `quality/p3`.

## 5. Dependencias y cómo NO bloquearte
- Con `fault=none` TC-F3-07 sale **INCONCLUSIVE** (criterio de entrada `@psp`): correcto. Se verifica en el ensayo de P2
  (`rehearsal`) y en P2 oficial (`official`).
- El script se escribe y prueba ya con el log de ejemplo; la lectura real necesita tu `gcloud` autenticado.
- **Ventana congelada vie 13:30–15:00**: nadie corre `@psp`; tú corres el journal **después** de P2.

**EXP-A (charter, 30 min, fuera de la ventana congelada, `dev-daniel`, comprador nuevo).** *Explorar sesión y
navegación (login, recarga, atrás/adelante entre fila y compra, enlaces directos a `/events/:id/buy`, dos pestañas,
cambio de comprador con la página abierta (TC-C6-08), catálogo que no pagina) para descubrir comportamientos no
especificados o inconsistentes.* Registro: `# | Hecho | Observado | Esperado (fuente) | ¿Defecto, hueco del requisito o
aceptable?`; debrief de 3 viñetas para §7.2. **No** son defectos (huecos deliberados): el pass de la fila no se verifica
aguas abajo (D-07), login sin password (D-06), `OrderPaid` sin consumidor.

## 6. Prompts para Claude Code
```text
Repo aforo. Crea la rama quality/p3-daniel desde origin/quality/p3.
Lee quality/p3/README.md, quality/p3/tasks/daniel.md,
quality/p3/system-tests/{fixtures.ts,requirements.ts,helpers/,support/}, contracts/openapi/orders.yaml,
functions/mock-payment-gateway/src/handler.ts e infra/envs/dev/functions.tf (solo lectura).
1) Implementa EXACTAMENTE TC-F3-07 de la guía §2 en tests/f3-circuit-breaker.api.spec.ts: M=8
   payment-intents con correlationId conocido, 503 PAYMENT_UNAVAILABLE en todos, orden PENDING, escribe
   quality/reports/p3/fr16-attempts.json y lo adjunta. El esperado sale del FR, nunca del código.
2) Escribe quality/p3/tools/psp-journal.mjs según el procedimiento de la guía (gcloud logging read,
   filtro por servicio y route "POST /payments", reintentos acotados de ingesta, conteo por
   correlationId, oráculo, plan B --window, salida fr16-journal.json {verdict, observedN, note}).
   Pruébalo SOLO con un log de ejemplo (tools/fixtures/psp-journal-sample.json, sin datos reales):
   tú no corres gcloud; yo lo correré en mi máquina.
Límites: no toques producto ni .github/; no corras make, gcloud ni terraform; inglés en código y
commits; Conventional Commits test(quality): …; cero sleeps en system-tests/.
Verificación: npm run typecheck:p3, npm run lint:p3, P3_NS=dev-daniel npm run test:p3 -- --grep TC-F3-07
(debe salir INCONCLUSIVE con fault=none: no lo "arregles"), node tools/psp-journal.mjs con el ejemplo.
Push y PR a quality/p3 con revisor Juan Esteban. Resumen final: TC -> veredicto y salida del script.
```
Segundo prompt (presentación, jue noche): *"Crea `quality/p3/presentation/index.html`, un solo HTML con el estilo de
`git show origin/quality/p2:quality/p2/presentation/index.html`; guion: riesgo → FR → diseño → entorno/datos → matriz →
hallazgos → riesgo residual; datos de `quality/reports/p3/traceability.md`; inglés en el código, texto de las
diapositivas en español; commit `docs(quality): p3 presentation`."*

## 7. Secciones del documento a cargo
**§3 Funcionalidades y requisitos (3 p.)**: (a) descomposición `Módulo | Funcionalidad | Requisitos`; (b) tabla de
riesgo:

| F | Impacto | Factores de probabilidad | Historial | Profundidad |
|---|---|---|---|---|
| F2 Reserva | Muy alto (dinero, sobreventa) | 5 reglas en conflicto, 4×409, idempotencia, transacción condicional | D2: overflow int4; defecto v5/v4 | Alta |
| F4 Resultado del pago | Muy alto | Asíncrono (Cloud Tasks), HMAC, carrera confirm/expire | D1 TC-C4-11/13 | Alta |
| F3 Iniciar pago | Muy alto | Externo con fallas, reintentos, CB global | D1 C5; E-06 | Media |
| F5 Expiración | Alto (inventario) | Timer + Pub/Sub + sweep; el actor es el tiempo | Sin E2E | Media |
| F1 Sala de espera | Alto (acceso a la compra) | Tick de admisión, SSE + fallback, TTL del pass en el cliente | D1 C3; TC-C6-08 | Media |

(c) tabla de los 24 FR con fuente y [A] — cópiala de `system-tests/requirements.ts` (es el registro oficial; [A]:
FR-12 total, FR-16 "llamadas", FR-20 (c), FR-23 tolerancia); (d) no seleccionadas: Login, Catálogo/Detalle, Mis pedidos
(impacto medio, sin dinero; se atraviesan en los escenarios; el organizador solo como setup de TC-F2-15); fuera de los FR
por decisión: D-07, D-06, `OrderPaid` sin consumidor, 429 y latencias; (e) por qué F3 y F4 son distintas (actores
distintos: el comprador inicia, la PSP notifica) y F5 tiene al tiempo como actor.
**§7.2 (con Juan José)**: orden SOLD_OUT vs LIMIT; tolerancia de expiración; "5 fallos" llamadas vs intentos; "Decline no
notifica" (web README) vs el webhook DECLINED del mock; "un solo `OrderPaid`" no observable; la home no pagina; reducción
silenciosa de la cantidad al refrescar; cambio de comprador con la página abierta; + hallazgos de EXP-A/EXP-B.
**Presentación** (sábado, con Juan José): guion riesgo → FR → diseño → entorno/datos → matriz → hallazgos → residual.

## 8. Calendario
| Medio día | Qué |
|---|---|
| Mié tarde | Tabla de FR; charters |
| Mié noche | §3 |
| Jue mañana | EXP-A (30 min); `psp-journal.mjs` + TC-F3-07 |
| Jue tarde | Ensayo de P2 19:00: propagación del `correlationId` y riesgo HALF_OPEN |
| Jue noche | Presentación v1 |
| Vie mañana | §7.2; revisión cruzada |
| Vie tarde | Journal de FR-16 tras P2 oficial; presentación final |
| Sáb | Presentan |
