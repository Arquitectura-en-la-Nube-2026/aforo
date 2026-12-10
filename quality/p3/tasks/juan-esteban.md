# P3 — Workflow, SC-1 y SC-2 · Juan Esteban

**Rama:** `quality/p3-juan-esteban` (desde `origin/quality/p3`) · **PR a:** `quality/p3` (revisa Julián) ·
**Namespace propio:** `dev-juan-esteban` · **Convenciones:** [`../README.md`](../README.md)

## 0. Flujo de trabajo, revisión y entorno
- **Flujo (como en D2):** rama propia `quality/p3-juan-esteban` (desde `origin/quality/p3`) → código + corridas locales →
  PR a `quality/p3` → llenas **tus propias** subsecciones del informe (primero las filas de diseño; los veredictos y la
  evidencia cuando exista la corrida oficial), marcadas «Para revisión de Julián».
- **Revisión:** Julián revisa tu PR a `quality/p3` y tus cambios en el informe.
- **Entorno:** es **a demanda**. Pide a Julián en el chat del equipo una ventana de pruebas (lo enciende ~20 min antes
  y lo apaga después). Tu namespace es `dev-juan-esteban`. Con el entorno apagado los tests salen **INCONCLUSIVE**: es lo
  esperado, no un fallo. URLs: web `https://aforo-web-131072608617.southamerica-east1.run.app`, gateway `https://aforo-gateway-131072608617.southamerica-east1.run.app`.

## 1. Rol y por qué
La UI es el único punto de entrada de los escenarios encadenados (requisito mínimo de la entrega) y la corrida oficial
se dispara por GitHub Actions: sin workflow no hay evidencia. **Cambio de alcance (decisión de Julián, jue 10 16:16):**
los Page Objects y `payOrder()` ya **no** son tuyos. Julián (dueño del harness) implementó todos los POs en
`quality/p3`; `payOrder()` ya existía (lo entregó David). Tu alcance queda en: el workflow por push + `run.json` (todos
los campos, incluido `faultRecoveredFrom` → `P3_FAULT_RECOVERED_FROM`), SC-1 y SC-2 escritos contra los POs
implementados, y tus secciones del documento (§4.4 escenarios, §5 workflow). Si necesitas un método de PO nuevo,
agrega el stub (firma + `notImplemented`) y pídeselo a Julián.

## 2. FR y TC propios
| FR | Texto (resumen) | Fuente |
|---|---|---|
| FR-01 | Unirse a un evento OPEN → 201, `position ≥ 1` | queue.yaml; acceptance 3 |
| FR-04 | Admisión → pass ≈ +600 s; la UI pasa a compra con countdown | queue.yaml; acceptance 4 |
| FR-06 | Sector + q válidos → `PENDING_PAYMENT`, `totalCents = precio·q`, disponibilidad −q | orders.yaml; acceptance 5–6 |
| FR-08 | Disponible < q → 409 `SOLD_OUT`, sin cambios | inventory.yaml |
| FR-09 | Confirmadas + q > max → 409 `LIMIT_EXCEEDED`, sin cambios | inventory.yaml |
| FR-14 | Pagar `PENDING_PAYMENT` → checkout con monto = `totalCents` | orders.yaml; acceptance 7 |
| FR-18 | Pay → `PAID` en el detalle y en Mis pedidos | acceptance 7–9 |
| FR-23 | Sin pago antes del TTL → `EXPIRED` y disponibilidad restaurada (tolerancia [A] 60 s) | acceptance; ADR-0003 |
| FR-24 | Tras `EXPIRED` el mismo comprador puede volver a reservar | state-machines.md |

Técnica: **escenarios** (L2 §6): SC-1 = *workflow* + *cross-system* (la PSP); SC-2 = *cross-actor* + tiempo.

| ID | F | FR (tags) | Técnica | Entradas | Esperado (oráculo) | API/UI | Fase |
|---|---|---|---|---|---|---|---|
| TC-SC1-01 | SC | `@SC @ui @psp @FR-01 @FR-04 @FR-06 @FR-09 @FR-14 @FR-18` | Workflow + cross-system | MAIN/General, un `buyer` | ver pasos 1–5 | UI | P1 |
| TC-SC2-01 | SC | `@SC @ui @psp @FR-06 @FR-08 @FR-18 @FR-23 @FR-24` | Cross-actor + tiempo | TTL30/Palco (cap 6, max 4, TTL 30 s), `twoBuyers` | ver pasos 1–5 | UI | P1 |

**TC-SC1-01** (en `rehearsal`/`official`; en `dev-*` la tarjeta no cae en la página 1):
1. Login (`buyer.loginUi(page)`) → catálogo: **solo si `qa.ns` es `rehearsal` u `official*`** se asierta
   `catalog.card(main.eventId)` visible; en `dev-*` navega directo con `EventPage.open(id)` y agrega la anotación
   `catalog-page-1: skipped in dev namespace`. (Catálogo no es una funcionalidad seleccionada: es el paso que encadena
   login con la cola; su aserción es de navegación.) Unirse a la cola: la UI muestra la fila (FR-01).
2. `joinQueue()` → `waitForAdmission()` (≤ `ADMISSION_MAX_MS`) → la compra muestra `passCountdown()` visible (FR-04).
3. `select('General')`, `setQuantity(3)` → `reserve()` → `pay()` → `MockCheckoutPage.amount()` = 3·precio (precio de
   `main.event.sectors`, FR-14) → `pay()` → `waitForStatus('PAID')` en el detalle → `OrdersPage.statusOf(id)` = `PAID`
   (FR-18).
4. Cola nueva → ×2 → `reserve()` rechaza (`await expect(buy.reserve()).rejects.toThrow()`) → mensaje de LIMIT
   (`BuyPage.error()`, texto de `es.ts`) y disponibilidad intacta leída por `api.availabilityOf` antes y después
   (FR-09: 3 confirmadas + 2 > 4).
5. ×1 → `PAID` (borde: 3 + 1 = 4, FR-09/FR-18).

**TC-SC2-01**:
1. B (`twoBuyers.b`) entra por la UI, llega a la compra, elige Palco y cantidad 4.
2. `b.waitForAvailabilityRefresh()` (= `waitForResponse` de `/availability`) → **inmediatamente** A reserva 4 por la
   API (`api.post('/api/v1/orders', { buyer: a, … })`).
3. Asertar `quantity()` de B sigue en 4 → B confirma (la ventana del refresco es ~10 s contra < 1 s de la API).
4. B ve SOLD_OUT en la UI (`reserve()` rechaza; el texto con `error()`), y la disponibilidad no cambia (FR-08).
5. A no paga → expira (poll ≤ `expiryMaxMs(30)`) → B ve 6 (`EventPage.available('Palco')`) → B reserva 4 → `PAID`
   (FR-23, FR-24, FR-18).
Riesgo: la fase del refresco; se mitiga con `waitForResponse` + aserción de la cantidad antes del clic.

## 3. Archivos a crear
- **POs**: ya **no** son tuyos; están implementados en `system-tests/pages/` (Julián). Úsalos tal cual: `EventPage`
  (`open`, `available`, `canJoin`, `joinQueue`), `QueuePage` (`position`, `waitForAdmission`, `isShown`), `BuyPage`
  (`select`, `setQuantity`, `quantity`, `maxOffered`, `passCountdown`, `waitForAvailabilityRefresh`, `reserve`, `error`),
  `OrderPage` (`open`, `status`, `waitForStatus`, `requestPayment`, `pay`, `errorPanel`), `MockCheckoutPage` (`amount`
  en cents, `pay`, `decline`) y `OrdersPage` (`open`, `statusOf`). `reserve()` rechaza si la pantalla muestra un error.
  Un método nuevo se le pide a Julián.
- **Workflow** `.github/workflows/p3-system-tests.yml` + `quality/p3/run.json`: `on: push` a `quality/p3` y
  `quality/p3-**` (no `workflow_dispatch`: exige el workflow en `main`). Lee `run.json` `{ns, grep, fault, slow}` y lo
  mapea: `ns` → `P3_NS`, `grep` → `--grep`/`--grep-invert` (p. ej. `"not @F3-fault"` → `--grep-invert @F3-fault`),
  `fault` → `P3_FAULT`, `slow: true` → job `slow` (`--project=slow`) en paralelo con `main` (`--project=main`).
  Pasos: guard anti-sleep (`npm run lint:p3`), typecheck, `npx playwright install --with-deps chromium`, tests,
  artifacts (html, blob, traces). Blobs con nombres distintos (`PLAYWRIGHT_BLOB_OUTPUT_NAME=report-<project>.zip`);
  job de merge: `npx playwright merge-reports --reporter=html,./quality/p3/system-tests/reporters/traceability.ts <dir>`
  que escribe la matriz en el job summary. `P3_WEBHOOK_SECRET` desde `secrets`; `P3_RUN_ID` = id de la corrida;
  `concurrency` que serialice las corridas contra dev (rate limit por IP). Paso opcional de fault observado
  (`P3_FAULT_OBSERVED`) solo si David confirma WIF. Campo nuevo de `run.json`: `faultRecoveredFrom` (`error`|`timeout`|vacío)
  → env `P3_FAULT_RECOVERED_FROM`, pasado igual que los demás campos (lo fija Julián en el paso de recuperación de P2).
  Plantilla de estructura:
  `git show origin/quality/p2:.github/workflows/p2-integration-tests.yml`.
- **Tests**: `system-tests/tests/sc1-purchase.ui.spec.ts`, `system-tests/tests/sc2-contention.ui.spec.ts`.
  Usan `buyer`/`twoBuyers`, `qa.slot('MAIN'|'TTL30')`, `api`, `requirePages(testInfo, …)` y los POs.

## 4. Convenciones y Definition of Done
- Título con el TC-ID (`TC-SC1-01 …`); tags exactos de la tabla; `// Oracle: FR-xx — …` por aserción; datos solo con
  `qa.slot(...)` y `buyer`/`twoBuyers`; oráculos **relativos** (leer disponibilidad antes); cero sleeps (`waitForTimeout`,
  `setTimeout`, `sleep(`, `page.clock` los rechaza `npm run lint:p3`); defecto confirmado = `test.fail()` con
  `// Known defect: …`; nunca leer bases ni logs de los servicios.
- **DoD**: `lint:p3` y `typecheck:p3` verdes; **dos pasadas seguidas** en Actions sobre tu namespace (hasta que exista
  el workflow, dos locales seguidas valen como ensayo); fila completa en la tabla de TC del documento; párrafo de
  derivación para §4.4; PR a `quality/p3` (revisa Julián).

## 5. Dependencias y cómo NO bloquearte
- Los POs ya están implementados: `requirePages(...)` ya no deja los SC en NOT RUN. Si te falta un método, agrégalo
  al stub (firma + `notImplemented`) y pídeselo a Julián (dueño del harness); no implementes POs tú.
- INCONCLUSIVE ≠ fallo (namespace no sembrado, entorno apagado). En `dev-juan-esteban` SC-1 corre con el paso 1
  degradado (anotación). `@psp` necesita `fault=none`.
- Correr: `P3_NS=dev-juan-esteban npm run test:p3 -- --grep @SC`; reporte en `quality/reports/p3/`.
  **Ventana congelada vie 13:30–15:00**: nadie corre `@psp` contra dev.

## 6. Prompt para Claude Code
```text
Repo aforo. Crea la rama quality/p3-juan-esteban desde origin/quality/p3.
Lee quality/p3/README.md, quality/p3/tasks/juan-esteban.md,
quality/p3/system-tests/{fixtures.ts,requirements.ts,pages/,helpers/,support/},
docs/evidence/happy-path/purchase.cjs y apps/web/src/lib/i18n/es.ts.
Los Page Objects de pages/ ya están implementados (los mantiene Julián): úsalos, no los modifiques;
si falta un método, agrega solo el stub (firma + notImplemented) y dilo en el resumen.
Paso 1: crea .github/workflows/p3-system-tests.yml y quality/p3/run.json exactamente como describe la
guía §3 (push a quality/p3 y quality/p3-**, jobs main/slow, merge-reports con el reporter de
trazabilidad en el job summary, concurrency, P3_WEBHOOK_SECRET desde secrets, y todos los campos de
run.json incluido faultRecoveredFrom -> P3_FAULT_RECOVERED_FROM).
Paso 2: implementa exactamente TC-SC1-01 y TC-SC2-01 de la guía §2 en
tests/sc1-purchase.ui.spec.ts y tests/sc2-contention.ui.spec.ts, con los tags indicados, contra los
POs implementados (reserve() rechaza cuando la pantalla muestra un error: léelo con error()).
El esperado sale del FR/contrato, nunca del código del producto.
Límites: no toques producto (services/, apps/, functions/, infra/); no corras make, gcloud ni
terraform; inglés en código y commits; Conventional Commits (test(quality): … / ci(quality): …).
Verificación: npm run typecheck:p3, npm run lint:p3, P3_NS=dev-juan-esteban npm run test:p3 -- --grep @SC.
Reporta INCONCLUSIVE / NOT RUN tal cual, sin "arreglarlos". Push y PR a quality/p3 (lo revisa Julián).
Resumen final: tabla TC -> veredicto y estado del workflow (última corrida en Actions).
```

## 7. Secciones del documento a cargo
- **§4.4 Escenarios**: SC-1 y SC-2 con tipo (workflow / cross-actor / cross-system), precondición que encadena cada
  paso, FR verificados y riesgo de la fase del refresco.
- **§5 (con David)**: stack (Playwright + TypeScript, `request` como actor API, un `browser.newContext()` por
  comprador), Page Objects (intención vs. mecánica; los implementó Julián, tú describes cómo los usan los SC),
  esperas por condición observable (`waitForResponse`, `expect.poll`,
  límites de `support/limits.ts`), workflow (push + `run.json` ata cada corrida a un SHA), evidencia (summary, HTML con
  traces).

## 8. Calendario
(Rehecho el jue 10 por la tarde: los POs pasaron a Julián.)

| Medio día | Qué |
|---|---|
| Jue tarde | Workflow por push + `run.json` completo (incl. `faultRecoveredFrom`) → PR a `quality/p3` |
| Jue noche | SC-1 y SC-2 contra los POs implementados; dos pasadas locales seguidas o en Actions si hay ventana |
| Vie mañana (antes de 12:00) | Estabilizar los SC (dos pasadas seguidas en Actions) y párrafos de §4.4 y §5 |
| Vie tarde | Veredictos y evidencia de la corrida oficial en tus subsecciones |
