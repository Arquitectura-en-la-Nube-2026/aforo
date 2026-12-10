# P3 — F1 Sala de espera (7), F3 Iniciar pago (7) y F5 Expiración (4) · Cristian

**Rama:** `quality/p3-cristian` (desde `origin/quality/p3`) · **PR a:** `quality/p3` (revisa Julián) · **Namespace propio:** `dev-cristian` · **Convenciones:** [`../README.md`](../README.md)

## 0. Flujo de trabajo, revisión y entorno
- **Flujo (como en D2):** rama propia `quality/p3-cristian` (desde `origin/quality/p3`) → código + corridas locales →
  PR a `quality/p3` → llenas **tus propias** subsecciones del informe (primero las filas de diseño; los veredictos y la
  evidencia cuando exista la corrida oficial), marcadas «Para revisión de Julián».
- **Revisión:** Julián revisa tu PR a `quality/p3` y tus cambios en el informe.
- **Entorno:** es **a demanda**. Pide a Julián en el chat del equipo una ventana de pruebas (lo enciende ~20 min antes
  y lo apaga después). Tu namespace es `dev-cristian`. Con el entorno apagado los tests salen **INCONCLUSIVE**: es lo
  esperado, no un fallo. URLs: web `https://aforo-web-131072608617.southamerica-east1.run.app`, gateway `https://aforo-gateway-131072608617.southamerica-east1.run.app`.

## 1. Rol y por qué
F1 controla el acceso a la compra (impacto alto; tick de admisión, SSE + fallback, TTL del pass en el cliente; historial
D1 C3 y TC-C6-08). F3 depende de un sistema externo con fallas y un circuit breaker global (impacto muy alto; D1 C5,
E-06). F5 devuelve inventario y su actor es el **tiempo** (impacto alto; sin E2E previo). Profundidad **media**.

## 2. FR y TC propios
| FR | Texto | Fuente |
|---|---|---|
| FR-01 | Unirse a un evento OPEN → 201, `position ≥ 1`, `estimatedWaitSeconds = ceil(position/batch)·interval` | queue.yaml; acceptance 3 |
| FR-02 | Evento SCHEDULED o CLOSED → 409 `SALE_NOT_OPEN`; la UI no ofrece entrar | queue.yaml; web README |
| FR-03 | Re-join → la entrada existente: misma posición (WAITING) o mismo `passToken` y `passExpiresAt` (ADMITTED) | queue.yaml:20,24; queue README:63,79 |
| FR-04 | Admisión → pass con `passExpiresAt ≈ now + 600 s`; la UI pasa a compra con countdown | queue.yaml; acceptance 4 |
| FR-05 | Pass vencido → la UI vuelve a la fila; `status` 404; el re-join entrega un pass nuevo | web README regla 3; queue README:77-78 |
| FR-14 | Pagar una orden `PENDING_PAYMENT` → checkout con monto = `totalCents` | orders.yaml; acceptance 7 |
| FR-15 | PSP fallando → 503 `PAYMENT_UNAVAILABLE`, error genérico con `correlationId`, orden sigue `PENDING_PAYMENT`; recuperada la PSP, un intento nuevo llega al checkout | D-18; E-06; web README regla 5 |
| FR-17 | Orden no `PENDING_PAYMENT` → 409 `RESERVATION_EXPIRED`; la UI no ofrece pagar | orders.yaml:94-97; web README |
| FR-23 | Sin pago antes del TTL → `EXPIRED` y disponibilidad restaurada (tolerancia [A] 60 s) | acceptance; ADR-0003 |
| FR-24 | Tras `EXPIRED` el mismo comprador puede volver a reservar | state-machines.md |

**F1 — técnicas.** EP de `saleState` {OPEN (válida), SCHEDULED, CLOSED (inválidas)}; ST de la entrada:
∅ → WAITING → ADMITTED → vencido, con re-join en cada estado. Constantes del **entorno** (no del contrato; se declaran
como diferencia): batch 500, intervalo 5 s, pass 600 s. Slots: MAIN (OPEN), SCHED, CLOSED.

| ID | FR (tags) | Técnica | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|
| TC-F1-01 | FR-01 | EP OPEN | join MAIN | 201, `position ≥ 1`, `estimatedWaitSeconds = ceil(pos/500)·5` | API | P1 |
| TC-F1-02 | FR-02 | EP SCHEDULED | join SCHED | 409 SALE_NOT_OPEN | API | P1 |
| TC-F1-03 | FR-02 | EP CLOSED | join CLOSED | 409 SALE_NOT_OPEN | API | P1 |
| TC-F1-04 | FR-03 | ST re-join | re-join inmediato (WAITING) y tras ADMITTED | misma posición / mismo `passToken` y `passExpiresAt`; si el tick ganó la carrera en la rama WAITING, se anota (no es fallo) | API | P1 |
| TC-F1-05 | FR-04 | ST admisión | join → esperar ADMITTED (≤ `ADMISSION_MAX_MS` = 25 s) | `passExpiresAt ≈ ahora + 600 s` (tolerancia declarada en el comentario del oráculo) | API | P1 |
| TC-F1-21 | FR-02 | EP en la UI | SCHED → `EventPage.canJoin()` | false (**ya existe**, ejemplar UI) | UI | P1 |
| TC-F1-22 | FR-05 `@slow` | ST vencido | admitido → compra → esperar el countdown real (600 s; `page.clock` prohibido: el servidor seguiría viendo el pass vigente) | la UI vuelve a la fila ("Tu turno venció"); `GET /queue/{id}/status` 404; re-join → `passToken` nuevo | UI | slow |

**F3 — DT fault mode × estado de la orden** (diseño de Juan José; tú la codificas):

| Regla | Fault mode | Estado de la orden | Acción esperada |
|---|---|---|---|
| R1 | none | PENDING_PAYMENT | 201 con `checkoutUrl`; checkout muestra monto = `totalCents` |
| R2 | error | PENDING_PAYMENT | 503 PAYMENT_UNAVAILABLE; sigue PENDING_PAYMENT |
| R3 | timeout | PENDING_PAYMENT | 503 PAYMENT_UNAVAILABLE; sigue PENDING_PAYMENT |
| R4 | cualquiera | EXPIRED | 409 RESERVATION_EXPIRED |
| R5 | cualquiera | PAID | 409 |
| R6 | none tras una falla | PENDING_PAYMENT | un intento nuevo llega al checkout (reintento cada ≥ `RECOVER_RETRY_MS` = 5 s, límite `RECOVER_MAX_MS` = 90 s, tiempo registrado) |

| ID | FR (tags) | Regla | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|
| TC-F3-01 | FR-14 `@psp` | R1 | MAIN q=2 → payment-intent → HTML del checkout | 201 con `checkoutUrl`; monto mostrado = `totalCents` | API | P1 |
| TC-F3-02 | FR-17 | R4 | TTL30/Mesa → EXPIRED (≤ `expiryMaxMs(30)`) → payment-intent | 409 RESERVATION_EXPIRED | API | P1 |
| TC-F3-03 | FR-17 `@psp` | R5 | `payOrder` → payment-intent otra vez | 409 | API | P1 |
| TC-F3-05 | FR-15 `@psp @F3-fault @F3-timeout` | R3 | payment-intent con `fault=timeout` | 503 PAYMENT_UNAVAILABLE + `correlationId`; orden PENDING | API | P2-timeout |
| TC-F3-04 | FR-15 `@psp @F3-fault @F3-error` | R2 | ídem con `fault=error` | ídem | API | P2-error |
| TC-F3-06 | **solo** FR-15 `@psp @F3-fault @F3-recover` | R6 | `fault=none` tras la falla; reintentar ≤ 90 s | llega al checkout; tiempo registrado. No lleva `@FR-16`: pasaría aunque no hubiera CB | API | P2-recover |
| TC-F3-20 | FR-15 `@ui @psp @F3-fault @F3-error` | R2 en la UI | Pagar desde `OrderPage` con `fault=error` | panel genérico con `correlationId` (`errorPanel()`); orden PENDING | UI | P2-error |

(TC-F3-07, la serie del circuit breaker de FR-16, es de Daniel.)

**F5 — técnicas.** BVA temporal sobre el TTL (antes: PENDING; después de TTL + 60 s: EXPIRED) y ST `EXPIRED →` reserva
nueva. Slot TTL30/Mesa (TTL 30 s, cap 10, max 4).

| ID | FR (tags) | Técnica | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|
| TC-F5-01 | FR-23 | BVA antes | reservar q=1 y leer de inmediato (t < 10 s) | PENDING_PAYMENT | API | P1 |
| TC-F5-02 | FR-23 | BVA después | esperar ≤ `expiryMaxMs(30)` | EXPIRED y disponibilidad = la leída antes de reservar | API | P1 |
| TC-F5-03 | FR-24 | ST | tras EXPIRED, el mismo comprador reserva | 201 | API | P1 |
| TC-F5-20 | FR-23 | UI | `OrderPage.waitForStatus('EXPIRED')` y `EventPage.available('Mesa')` | "Vencido" y disponibilidad restaurada | UI | P1 |

Tags de feature: `@F1`/`@F3`/`@F5` + `@api`/`@ui`. Todo `@psp` exige el fault mode de sus tags (`@F3-timeout` →
timeout, `@F3-error` → error, el resto → none); si no coincide, INCONCLUSIVE.

**TC-F3-06 (`@F3-recover`) es distinto:** solo es evidencia si la corrida **inyectó una falla y se recuperó** (fault
mode `error`/`timeout` declarado u observado y luego `none`, según `P3_FAULT` / `P3_FAULT_OBSERVED`). Con
`P3_FAULT=none` a secas el harness hoy lo **corre y pasa en vacío** (un solo 201): eso no prueba la recuperación. Lo
correcto es que quede INCONCLUSIVE por el mecanismo de precondición del harness (fixture `systemAvailable`), **no** con un
`test.skip` propio en el spec. El harness ya lo hace: sin `P3_FAULT_RECOVERED_FROM=error|timeout` (y fault mode actual
`none`), todo `@F3-recover` sale INCONCLUSIVE. En corridas locales igual puedes excluirlo con `--grep-invert @F3-fault`.

## 3. Archivos a crear
| Archivo | TC | Usa |
|---|---|---|
| `system-tests/tests/f1-queue.api.spec.ts` | F1-01…F1-05 | `api`, `buyer`, `qa.slot('MAIN'|'SCHED'|'CLOSED')`, `ADMISSION_MAX_MS`, `POLL_INTERVALS` |
| `system-tests/tests/f1-queue.ui.spec.ts` (ya tiene F1-21) | F1-22 | `EventPage`, `QueuePage`, `BuyPage.passCountdown()`, `requirePages` |
| `system-tests/tests/f3-start-payment.api.spec.ts` | F3-01…F3-06 | `api.expectProblem`, `payOrder` (03), `qa.slot('MAIN'|'TTL30')`, `expiryMaxMs`, `RECOVER_*` |
| `system-tests/tests/f3-start-payment.ui.spec.ts` | F3-20 | `OrderPage.pay()`, `OrderPage.errorPanel()`, `requirePages` |
| `system-tests/tests/f5-expiry.api.spec.ts` | F5-01…F5-03 | `api.availabilityOf`, `qa.slot('TTL30')`, `expiryMaxMs` |
| `system-tests/tests/f5-expiry.ui.spec.ts` | F5-20 | `OrderPage.waitForStatus`, `EventPage.available`, `requirePages` |

## 4. Convenciones y Definition of Done
- Título con el TC-ID (`TC-F1-04 re-join returns the same entry …`); tags exactos de las tablas; datos solo con
  `qa.slot(...)` y `buyer`/`twoBuyers` (emails únicos); oráculos **relativos** (leer disponibilidad antes); cero sleeps
  (solo `expect.poll`, `toPass`, `waitForResponse`, `waitForURL`; `npm run lint:p3` lo vigila); un
  `// Oracle: FR-xx — …` por aserción; defecto confirmado = `test.fail()` con `// Known defect: …`; nunca leer bases ni
  logs de los servicios.
- Todo test `@psp` o que pague (`payOrder`, completar un checkout) pide su slot con `qa.slot(name, { payable: true })`:
  en `base` sale NOT RUN (precondition) y nunca paga.
- **DoD**: `lint:p3` verde; **dos pasadas seguidas** en Actions sobre `dev-cristian` (hasta que exista el workflow, dos
  locales seguidas); fila completa en la tabla de TC del documento; párrafo de derivación para §4; PR a `quality/p3`.

## 5. Dependencias y cómo NO bloquearte
- **F3-04/05/06/20 se escriben ya** y quedan INCONCLUSIVE con `fault=none` (F3-06: ver la nota de §2; local:
  `--grep-invert @F3-fault`); se verifican en el **ensayo de P2 del jue
  19:00** (namespace `rehearsal`, lo opera David).
- UI (F1-22, F3-20, F5-20): los Page Objects ya están implementados (Julián, dueño del harness). Si falta un método,
  agrégalo al stub (firma + `notImplemented`) y pídeselo a Julián.
- INCONCLUSIVE ≠ fallo. Sin `dev-cristian` sembrado: F1-01/03 se ensayan con `P3_NS=base` (MAIN = Concierto, CLOSED =
  Festival; TTL30/SCHED no existen ahí → INCONCLUSIVE; **nunca pagar** en `base`).
- Correr: `P3_NS=dev-cristian npm run test:p3 -- --grep @F1` (F1-22: `--project=slow`, ~11 min); reporte en
  `quality/reports/p3/`. **Ventana congelada vie 13:30–15:00**: nadie corre `@psp` contra dev.

## 6. Prompt para Claude Code
```text
Repo aforo. Crea la rama quality/p3-cristian desde origin/quality/p3.
Lee quality/p3/README.md, quality/p3/tasks/cristian.md,
quality/p3/system-tests/{fixtures.ts,requirements.ts,pages/,helpers/,support/} y los contratos
contracts/openapi/{queue,orders}.yaml, docs/architecture/state-machines.md y apps/web/README.md.
Implementa EXACTAMENTE los TC de las tablas §2 de la guía (F1-01..05, F1-22, F3-01..06, F3-20,
F5-01..03, F5-20) en los archivos de §3, con los tags indicados. TC-F1-21 ya existe: es el ejemplar UI.
El esperado sale del FR/contrato, nunca del código del producto.
F3-04/05/06/20 se escriben ya; con fault=none quedan INCONCLUSIVE: no los cambies para que pasen.
F3-06 solo cuenta tras una falla inyectada y recuperada (P3_FAULT / P3_FAULT_OBSERVED); sin eso debe salir
INCONCLUSIVE por la precondición del harness, nunca con un skip propio. En local: --grep-invert @F3-fault.
F1-22 espera el countdown real (prohibido page.clock y cualquier sleep).
Límites: no toques producto ni .github/; no corras make, gcloud ni terraform; inglés en código y
commits; Conventional Commits test(quality): …
Verificación: npm run typecheck:p3, npm run lint:p3,
P3_NS=dev-cristian npm run test:p3 -- --grep "@F1|@F3|@F5" (o P3_NS=base sin @psp).
Reporta INCONCLUSIVE / NOT RUN tal cual, sin "arreglarlos".
Push y PR a quality/p3 (lo revisa Julián).
Resumen final: tabla TC -> veredicto.
```

## 7. Secciones del documento a cargo
- **§4 F1, F3 (con Juan José) y F5** (~1,5 p.): tabla de derivación (FR · propiedad observable · técnica · TC); clases
  de `saleState`; diagrama ST de la entrada de la fila; DT de F3 (R1–R6); BVA temporal de F5 y ST de la orden; tabla de
  TC (una fila por TC: ID, F, FR, técnica, entradas abreviadas, esperado).

## 8. Calendario
| Medio día | Qué |
|---|---|
| Mié tarde | Diseñar los TC (esta guía) |
| Mié noche | API F1 (01–05), F5 (01–03) |
| Jue mañana | F5; F3 R1, R4, R5 (F3-01/02/03); F3-04/05/06 escritos |
| Jue tarde | F1-22, F3-20; ensayo de P2 19:00 (mira tus F3 en `rehearsal`) |
| Jue noche | F5-20 |
| Vie mañana | §4 F1/F3/F5; dos pasadas seguidas |
| Vie tarde | Veredictos y evidencia de la corrida oficial en tus subsecciones |
