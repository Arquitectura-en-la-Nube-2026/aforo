# P3 — F2 Reserva (16 TC) y F4 Resultado del pago (11 TC) · Sergio

**Rama:** `quality/p3-sergio` (desde `origin/quality/p3`) · **PR a:** `quality/p3` (revisa Julián) ·
**Namespace propio:** `dev-sergio` · **Convenciones:** [`../README.md`](../README.md)

## 0. Flujo de trabajo, revisión y entorno
- **Flujo (como en D2):** rama propia `quality/p3-sergio` (desde `origin/quality/p3`) → código + corridas locales →
  PR a `quality/p3` → llenas **tus propias** subsecciones del informe (primero las filas de diseño; los veredictos y la
  evidencia cuando exista la corrida oficial), marcadas «Para revisión de Julián».
- **Revisión:** Julián revisa tu PR a `quality/p3` y tus cambios en el informe.
- **Entorno:** es **a demanda**. Pide a Julián en el chat del equipo una ventana de pruebas (lo enciende ~20 min antes
  y lo apaga después). Tu namespace es `dev-sergio`. Con el entorno apagado los tests salen **INCONCLUSIVE**: es lo
  esperado, no un fallo. URLs: web `https://aforo-web-131072608617.southamerica-east1.run.app`, gateway `https://aforo-gateway-131072608617.southamerica-east1.run.app`.

## 1. Rol y por qué
F2 y F4 son las funcionalidades de mayor riesgo: impacto **muy alto** (dinero y sobreventa) y probabilidad alta (F2: 5
reglas en conflicto, cuatro 409, idempotencia, transacción condicional; F4: asíncrono por Cloud Tasks, HMAC, carrera
confirm/expire). Historial: D2 overflow int4 y defecto ids v5/v4; D1 TC-C4-11/13. **Profundidad alta.**

## 2. FR y TC propios
| FR | Texto | Fuente | [A] |
|---|---|---|---|
| FR-06 | Sector + q válidos → 201 `PENDING_PAYMENT`, `totalCents = precio·q`, disponibilidad −q | orders.yaml; acceptance 5–6 | |
| FR-07 | q < 1, no entera o fuera de rango → 422 `VALIDATION_ERROR`, sin cambios | orders.yaml; conventions.md | |
| FR-08 | Disponible < q → 409 `SOLD_OUT`, sin cambios | inventory.yaml | |
| FR-09 | Confirmadas + q > max → 409 `LIMIT_EXCEEDED`, sin cambios | inventory.yaml | |
| FR-10 | Una reserva ACTIVE por comprador y evento → 409 `ACTIVE_RESERVATION_EXISTS` | conventions.md; state-machines.md | |
| FR-11 | Misma llave y body → misma orden + `Idempotent-Replayed`; body distinto → 409 `IDEMPOTENCY_CONFLICT` | conventions.md | |
| FR-12 | La UI no ofrece una cantidad que el servidor rechazaría por FR-08/09 | derivado | [A] |
| FR-13 | Todo evento publicado es reservable | conventions.md:100; catalog.yaml | |
| FR-18 | Pay → `PAID` en el detalle y en Mis pedidos | acceptance 7–9 | |
| FR-19 | Decline → sigue `PENDING_PAYMENT`; un intento nuevo crea un pago nuevo y llega a `PAID` | state-machines.md; web README | |
| FR-20 | Webhook: (a) firma inválida → 401 `INVALID_SIGNATURE`; (b) duplicado → sin cambios; (c) APPROVED sobre un pago DECLINED → sin cambios | conventions.md; state-machines.md | (c) |
| FR-21 | APPROVED después de expirar → `REFUND_PENDING` | state-machines.md | |
| FR-22 | Consultar la orden de otro comprador → 404 | orders.yaml | |

**F2 — técnicas.** EP+BVA de q: clases {entero ≥ 1 válido}, {≤ 0}, {no entero}, {fuera de rango int4}; bordes 0/1,
1.5, 2³¹. BVA de disponibilidad (sector cap 3: q=3 OK, q=4 SOLD_OUT). BVA de límite (max 4: q=4 OK, q=5 LIMIT; acumulado
3 pagadas + 1 OK / + 2 LIMIT, con `payOrder()`). **DT de idempotencia**: R1 misma llave + mismo body → misma orden +
`Idempotent-Replayed: true`; R2 misma llave + body distinto → 409 `IDEMPOTENCY_CONFLICT`; R3 llave nueva con reserva
ACTIVE → 409 `ACTIVE_RESERVATION_EXISTS`. **SOLD_OUT ∧ LIMIT** → 409 con **cualquiera** de los dos códigos y nada
decrementado (el orden de validación no está especificado → problema de requisito, §7.2; el oráculo no sale del código).
Un sector por caso de BVA: B1 → F2-05, B2 → F2-06, B3 → F2-11; si el sector no está en su capacidad inicial (3) →
INCONCLUSIVE (namespace gastado).

| ID | FR (tags) | Técnica | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|
| TC-F2-01 | FR-06 | EP válida | MAIN/General q=1 | 201 PENDING_PAYMENT; totalCents = precio·1; disp −1 (**ya existe**, ejemplar) | API | P1 |
| TC-F2-02 | FR-07 | BVA bajo | q=0 | 422 VALIDATION_ERROR; disp igual | API | P1 |
| TC-F2-03 | FR-07 | EP no entera | q=1.5 | 422; disp igual | API | P1 |
| TC-F2-04 | FR-07 | BVA tipo | q=2³¹ | 422 (500 = defecto, candidato D2 overflow int4) | API | P1 |
| TC-F2-05 | FR-06, FR-08 | BVA disp = q | B1 q=3 | 201; disp B1 = 0 | API | P1 |
| TC-F2-06 | FR-08 | BVA disp < q | B2 q=4 | 409 SOLD_OUT; disp igual | API | P1 |
| TC-F2-07 | FR-09 | BVA límite | General q=4 | 201 | API | P1 |
| TC-F2-08 | FR-09 | BVA límite+1 | General q=5 | 409 LIMIT_EXCEEDED; disp igual | API | P1 |
| TC-F2-09 | FR-09 `@psp` | BVA acumulado | 3 + `payOrder` → 1 | 201 (borde 4) | API | P1 |
| TC-F2-10 | FR-09 `@psp` | BVA acumulado+1 | 3 + `payOrder` → 2 | 409 LIMIT_EXCEEDED; disp igual | API | P1 |
| TC-F2-11 | FR-08, FR-09 | DT conflicto | B3 q=5 | 409 SOLD_OUT **o** LIMIT_EXCEEDED; disp B3 igual | API | P1 |
| TC-F2-12 | FR-10 | DT R3 | q=1, luego q=1 con llave nueva | 409 ACTIVE_RESERVATION_EXISTS; disp −1 una sola vez | API | P1 |
| TC-F2-13 | FR-11 | DT R1 | mismo POST dos veces, misma llave | mismo `orderId`, header `Idempotent-Replayed: true`; disp −q una vez | API | P1 |
| TC-F2-14 | FR-11 | DT R2 | misma llave, otra q | 409 IDEMPOTENCY_CONFLICT | API | P1 |
| TC-F2-15 | FR-13 | EP origen del evento | evento creado y publicado por la API del organizador → reservar q=1 | esperado 201 (FR-13); observado 422 (ids v5 vs `@IsUUID('4')`) → `test.fail()` = XFAIL | API | P1 |
| TC-F2-20 | FR-12 | BVA en la UI | `BuyPage.maxOffered()` en General y en un sector B | = min(4, disponibilidad leída antes) | UI | P1 |

**F4 — técnicas.** DT outcome {APPROVED, DECLINED} × reserva {vigente, expirada}; DT de webhook (a firma inválida,
b duplicado, c APPROVED sobre DECLINED [A]); ST de Order (`PENDING_PAYMENT → PAID | EXPIRED`, `EXPIRED → REFUND_PENDING`
con APPROVED tardío) y Payment, incluidas transiciones inválidas. El test actúa como la PSP con `P3_WEBHOOK_SECRET`
(`signWebhook(rawBody, secret)`, header `X-Signature: sha256=<hex>`, `POST /api/v1/payments/webhook`, body
`{notificationId, paymentId, orderId, status, occurredAt}`, enviado con `rawBody` byte a byte); sin secreto →
`requireWebhookSecret(testInfo)` lo deja NOT RUN. F4-05 no lo necesita (firma con un secreto falso). Ausencia de
cambio con `expectStays(probe, esperado, PAID_MAX_MS)`.

| ID | FR (tags) | Técnica | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|
| TC-F4-01 | FR-18 `@psp` | DT APPROVED×vigente | MAIN q=1 → `payOrder` | PAID en `GET /orders/{id}` y en `GET /orders` | API | P1 |
| TC-F4-02 | FR-19 `@psp` | DT DECLINED×vigente + ST | `payOrder(…,'DECLINED')` → intento nuevo → APPROVED | sigue PENDING_PAYMENT; 2.º `paymentId` distinto; luego PAID | API | P1 |
| TC-F4-03 | FR-21 `@psp` | DT APPROVED×expirada | TTL30/Mesa q=1; payment-intent **antes** de expirar; esperar EXPIRED (≤ `expiryMaxMs(30)`); `GET <checkoutUrl>/complete?outcome=APPROVED` | REFUND_PENDING | API | P1 |
| TC-F4-04 | FR-19, FR-21 `@psp` | DT DECLINED×expirada | igual, completar DECLINED | sigue EXPIRED (`expectStays`) | API | P1 |
| TC-F4-05 | FR-20 `@psp` | DT webhook a | webhook firmado con un secreto incorrecto | 401 INVALID_SIGNATURE; orden igual | API | P1 |
| TC-F4-06 | FR-20 `@psp` | DT webhook b | webhook APPROVED válido (notificationId N) → PAID → reenviar N | 2.º 200 y sin cambios | API | P1 |
| TC-F4-07 | FR-20 `@psp` | DT webhook c [A] | completar DECLINED en el mock; el DECLINED también llega por webhook firmado (el mock lo envía ~2 s después), así que hay que esperar a que esté procesado antes del APPROVED tardío: enviar tú el webhook DECLINED firmado (`notificationId` N1) y esperar `200` (orders responde tras el commit; review B2 del PR #70) → webhook APPROVED firmado, mismo `paymentId`, `notificationId` N2 nuevo | sigue PENDING_PAYMENT | API | P1 |
| TC-F4-08 | FR-22 | Autorización (L2 §5) | comprador B lee la orden de A | 404 | API | P1 |
| TC-F4-09 | FR-20 `@psp` | ST inválida | mismo checkout: DECLINED y luego APPROVED | sin cambio (PENDING_PAYMENT); se espera **PASS**: el defecto de componente D1 TC-C4-11 no es alcanzable por el camino representativo (L1 §5) | API | P1 |
| TC-F4-20 | FR-18, FR-19 `@psp` | Escenario UI | Decline → reintentar → Pay | PAID en el detalle y en Mis pedidos | UI | P1 |
| TC-F4-21 | FR-21 `@psp` | Escenario UI | TTL30: reservar, abrir checkout, esperar a que la reserva expire y ver "Vencido" en una segunda pestaña/página (la página abierta no se refresca sola), Pay | "Reembolso en proceso" (REFUND_PENDING) en el detalle | UI | P1 |

Todo `@psp` corre solo con `fault=none` (si no, INCONCLUSIVE). Tags de feature: `@F2`/`@F4` + `@api`/`@ui`.

**Datos y re-ejecución.** B1/B2/B3 son de un solo uso por corrida: F2-05 deja B1 en 0 hasta que su orden expira
(TTL 480 s → ~9 min); F2-06/F2-11 no consumen. Para las "dos pasadas seguidas" en `dev-sergio`, espera ≥ 9 min entre
pasadas o pide a David re-sembrar con `FORCE=1`; si un sector no está en su cap inicial el test sale INCONCLUSIVE
(correcto: no lo "arregles"). **F2-15 (setup como organizador):** el `buyer` del fixture crea el evento con
`POST /api/v1/events` → `PUT /api/v1/events/{id}/sales-rules` (venta abierta desde `now−1h`, max 4, TTL 480, un sector
cap 5) → `POST /api/v1/events/{id}/publish`, con `startsAt ≥ now+300d` y nombre `QA <ns> F2-15 <runId>` (no ensucia la
página 1). El esperado (201) sale de FR-13; el observado 422 se documenta como defecto con `test.fail()`. Ojo: el
fixture `api` solo expone `get`/`post`; para el `PUT` usa `api.request.put(path, { headers, data })` poniendo a mano
`Authorization: buyer.authHeader`, `Idempotency-Key` (v4 nuevo), `X-Correlation-Id` y `Content-Type`, o pide a David
un `api.put` en el fixture (PR de harness).

## 3. Archivos a crear
| Archivo | TC | Usa |
|---|---|---|
| `system-tests/tests/f2-reserve.api.spec.ts` (ya tiene F2-01) | F2-02…F2-15 | `api` (`post`, `availabilityOf`, `expectProblem`), `buyer`, `qa.slot('MAIN')`, `payOrder` (09/10) |
| `system-tests/tests/f2-reserve.ui.spec.ts` | F2-20 | `buyer.loginUi`, `EventPage`, `QueuePage`, `BuyPage.maxOffered()`, `requirePages` |
| `system-tests/tests/f4-payment-outcome.api.spec.ts` | F4-01…F4-09 | `payOrder`, `signWebhook`, `requireWebhookSecret`, `expectStays`, `twoBuyers` o dos `buyer` (08), `qa.slot('MAIN'|'TTL30')`, `expiryMaxMs` |
| `system-tests/tests/f4-payment-outcome.ui.spec.ts` | F4-20, F4-21 | `OrderPage`, `MockCheckoutPage`, `OrdersPage`, `requirePages` |

Parametriza los casos de BVA/EP de F2 (un `test` por TC-ID, títulos únicos).

## 4. Convenciones y Definition of Done
- Título empieza con el TC-ID (`TC-F2-07 q=4 at the limit …`); tags `[feature, …@FR-xx, @api|@ui]` + `@psp` si toca
  la PSP (incluye `payOrder`). Datos solo con `qa.slot(...)` y `buyer`/`twoBuyers` (emails únicos); oráculos
  **relativos** (leer disponibilidad antes); cero sleeps (`npm run lint:p3`); un `// Oracle: FR-xx — …` por aserción;
  defecto confirmado = `test.fail()` con `// Known defect: …`; nunca leer bases ni logs de servicios del SUT.
- Todo test `@psp` o que pague (`payOrder`, completar un checkout) pide su slot con `qa.slot(name, { payable: true })`:
  en `base` sale NOT RUN (precondition) y nunca paga.
- **DoD**: IDs y tags registrados (`lint:p3` verde); **dos pasadas seguidas** en Actions sobre `dev-sergio` (hasta que
  exista el workflow, dos locales seguidas valen como ensayo); fila completa en la tabla de TC del documento; párrafo de
  derivación para §4; PR a `quality/p3` (revisa Julián).

## 5. Dependencias y cómo NO bloquearte
- `payOrder` y `signWebhook` ya están. UI (F2-20, F4-20/21): los Page Objects ya están implementados (Julián, dueño
  del harness). Si te falta un método de PO, agrégalo al stub (firma + `notImplemented`) y pídeselo a Julián.
- INCONCLUSIVE ≠ fallo (namespace no sembrado, entorno apagado, sector gastado). NOT RUN = falta un insumo
  (`P3_WEBHOOK_SECRET`, PO stub). Sin `dev-sergio` sembrado: ensaya el curso principal API con `P3_NS=base` (**sin
  pagar**: nada `@psp`).
- Correr: `P3_NS=dev-sergio npm run test:p3 -- --grep @F2` (o `@F4`); reporte en `quality/reports/p3/`.
  **Ventana congelada vie 13:30–15:00**: nadie corre `@psp` contra dev.

## 6. Prompt para Claude Code
```text
Repo aforo. Crea la rama quality/p3-sergio desde origin/quality/p3.
Lee quality/p3/README.md, quality/p3/tasks/sergio.md,
quality/p3/system-tests/{fixtures.ts,requirements.ts,pages/,helpers/,support/} y los contratos
contracts/openapi/{orders,inventory,catalog}.yaml, contracts/conventions.md y
docs/architecture/state-machines.md.
Implementa EXACTAMENTE los TC de la tabla §2 de la guía (F2-02..F2-15, F2-20, F4-01..F4-09,
F4-20, F4-21) en los archivos de §3, con los tags indicados. TC-F2-01 ya existe: es el ejemplar.
El esperado sale del FR/contrato, nunca del código del producto. TC-F2-15 lleva test.fail() con
// Known defect: …; TC-F2-11 acepta SOLD_OUT o LIMIT_EXCEEDED.
Límites: no toques producto ni .github/; no corras make, gcloud ni terraform; inglés en código y
commits; Conventional Commits test(quality): …; cero sleeps; nunca escribas P3_WEBHOOK_SECRET.
Verificación: npm run typecheck:p3, npm run lint:p3, P3_NS=dev-sergio npm run test:p3 -- --grep "@F2|@F4"
(o P3_NS=base sin @psp si dev-sergio no está sembrado). Reporta INCONCLUSIVE / NOT RUN tal cual,
sin "arreglarlos".
Push y PR a quality/p3 (lo revisa Julián). Resumen final: tabla TC -> veredicto.
```

## 7. Secciones del documento a cargo
- **§4 F2 y F4** (~1,5 p.): tabla de derivación (FR · propiedad observable · técnica · TC); clases y bordes de q, de
  disponibilidad y de límite; DT de idempotencia y DT outcome×reserva y de webhook **dibujadas**; ST de Order/Payment;
  tabla de TC (una fila por TC: ID, F, FR, técnica, entradas abreviadas, esperado).
- **§7.1 Defectos**: por cada defecto confirmado (F2-15 y lo que salga): FR, pasos para reproducir, esperado vs.
  observado, severidad.

## 8. Calendario
| Medio día | Qué |
|---|---|
| Mié tarde | Diseñar los TC (esta guía) |
| Mié noche | API F2 (02–08, 11–14) |
| Jue mañana | F2-09/10/15; F4-01…F4-05 |
| Jue tarde | F4-06…F4-09 |
| Jue noche | UI F2-20, F4-20/21 (con los POs del harness, ya implementados) |
| Vie mañana | §4 F2/F4; dos pasadas seguidas |
| Vie tarde | §7.1 con los resultados oficiales |
