# DEF-06: reservas ACTIVE sin orden hasta el TTL (sin compensación en orders)

**Veredicto: CONFIRMADO** (mecanismo y efecto). **Matiz:** el disparador inmediato no es el reemplazo de revisión de orders en sí, sino que la llamada orders -> inventory supera su timeout de 2,0 s; el reemplazo (C2-C) y el fallo del PSP (C2-D) coincidieron con una saturación de inventory, y la fuente de esa saturación no está aislada por esta evidencia.
**Severidad:** Mayor. No hay sobreventa ni pérdida de dinero (R4 sin sobreventa, `doubleCharges` = 0 en `c2-d-base-r1`), pero asientos retenidos hasta 480 s sin que exista orden: 1.037 de 4.000 asientos huérfanos en `c2-c-base-r2` (26 %) y 1.281 de 5.300 en `c2-d-base-r1` (24 %), y los compradores que abandonan tras el 500 no pueden recuperarlos.
**Corridas de evidencia:** `c2-c-base-r1..r3`, `c2-d-base-r1` (y, con el mismo mecanismo a menor escala, `c2-a-base-r1..r3`, `c2-a-ctl-r1`).

## Mecanismo (código)

`OrdersService.createOrder` (`services/orders/src/orders/orders.service.ts`) llama a `inventory.createReservation` y después inserta la orden. `InventoryClient.post` convierte cualquier fallo de transporte (timeout de respuesta de 2.000 ms, `HTTP_RESPONSE_TIMEOUT_MS`) o cualquier 5xx de inventory en `DomainError('INTERNAL')`, es decir, 500 al cliente. Inventory sigue procesando la petición abandonada y confirma la reserva (ACTIVE) después de que orders ya respondió. En `services/orders/src` no existe ninguna llamada de liberación o cancelación (`grep release|compensat|cancel` solo encuentra `client.release()` del pool de BD): la reserva solo se libera cuando vence su TTL (480 s) por el scheduler de expiración de inventory. La idempotencia ayuda únicamente si el comprador reintenta con la misma clave (población `pr`); la población `pa` (abandona) deja la reserva huérfana.

## Evidencia (logs.ndjson unidos por correlationId a series.ndjson)

| Corrida | Orphans (oracle.json) | `pa` / `pr` | `pa` con 500 en orders y 201 en inventory | Latencia de inventory en esas peticiones (mediana / máx.) | Lectura vs. primer vencimiento |
|---|---|---|---|---|---|
| `c2-c-base-r1` | 1 | 1 / 0 | 1 | 2.541 ms (única) | leído 13:14:21, primer `expires_at` 13:19:24 |
| `c2-c-base-r2` | 1.037 | 392 / 645 | 392 | 10.245 / 16.237 ms (todas las 500 con 201) | leído 13:26:27, primer `expires_at` 13:31:56 |
| `c2-c-base-r3` | 465 | 204 / 261 | 204 | 11.209 / 15.417 ms | leído 13:38:53, primer `expires_at` 13:45:12 |
| `c2-d-base-r1` | 1.281 | 453 / 828 | 453 | 11.394 / 16.113 ms | leído 13:52:00, primer `expires_at` 13:56:58 |

- **Coincidencia exacta:** el número de orphans de la población `pa` es igual al de peticiones `pa` con 500 en orders cuya reserva existe con 201 en inventory (392, 204, 453, 1) en las cuatro corridas. Todas las lecturas ocurren antes del primer vencimiento, de modo que las reservas siguen ACTIVE sin orden y no han expirado (el chequeo `consistency` de r2 muestra 3.117 ACTIVE en total).
- **Qué falló:** en r2, 3.043 respuestas 500 de `POST /api/v1/orders` (orders y gateway); inventory respondió 201 a 1.451 de ellas (tardó 10-16 s), 409 a 190, 500 (`Unhandled exception`, ProblemJsonFilter) a 1.146 y no registró línea en 256. En el cliente los 500 tienen mediana 3,6 s y máximo 8,9 s (timeout de 2,0 s de orders más cola).
- **Cronología:** la latencia p50 de inventory pasa de ~146 ms a 3,5-9 s desde 13:23:50 en r2 (justo después de `trafficFullMs` 13:23:48 de la revisión `aforo-orders-00012-674`) y desde ~13:37:10 en r3; en r1 no hubo degradación (p50 ~146 ms durante todo el run, un solo 500). En `activity.ndjson` de r2 aparecen esperas `transactionid` (2-4 conexiones de inventory) sobre la fila caliente del sector con `DB_POOL_MAX=2`.
- **No hay `breaker_state` en estos logs** (0 líneas): el breaker de orders protege la llamada al PSP, no la de inventory, así que no actuó en este camino.
- **Control en C2-A:** `c2-a-ctl-r1` (R1 = 59, R3 = 2,269 s) y `c2-a-base-r1..r3` (R1 = 63/60/65, R3 ~2,1 s) muestran el mismo patrón con un bloqueo de fila de 5 s sin reemplazo de revisión: el timeout de 2,0 s deja huérfanos. Por eso la causa es la ausencia de compensación, no el reemplazo de revisión.

## Qué no queda demostrado

Qué satura a inventory en r2/r3/D (retry amplification de `pr`, 2 conexiones por instancia, fila caliente). En D no hubo reemplazo de orders y la degradación aparece igual (13:49), por lo que el reemplazo no es la causa única. Los reps C tienen además R2/R3 no medibles (reemplazo + restauración ~190 s > 180 s de medición), pendiente C' de 360 s.

## Táctica candidata (no ejecutada)

Compensación en orders: ante timeout o 5xx tras `createReservation`, liberar por la clave de idempotencia o reintentar el POST con la misma clave hasta resolverlo (la reserva ya es idempotente en inventory). Requiere decisión de diseño y, probablemente, un endpoint de liberación en `contracts/openapi/inventory.yaml`.
