# C4 — notas de reproducción manual (borrador) · Sergio

**Estado:** borrador, insumo no bloqueante para `results/results-C4.md` (Julián / Claude Code).
**Entrega:** vie 18 dic 10:00. **No ejecutado contra `dev`** (regla §11 de `tasks/sergio.md`): los pasos de abajo
están redactados contra la guía (`tasks/sergio.md` §2) y el código (citado por archivo), con valores de ejemplo.
Una reproducción real solo ocurre en un slot que da Julián; cuando exista `evidence/c4-*` estas notas se completan
con lo observado, nunca se cambia el umbral ni el criterio de éxito después de ver un resultado.

## Leyenda de estado por paso
- **esperado por código** — predicción de lo que debería pasar, leída del código citado, sin ejecutar nada.
- **pendiente de evidencia** — el paso necesita algo que no está disponible desde aquí (acceso a `dev`, una cuenta,
  el job inyector, el journal de Firestore).
- **observado** — completado desde `evidence/c4-<run-id>` cuando exista (placeholder hasta entonces).

Nunca se escribe un token, el secreto del webhook ni una cuenta real en este documento: todo entra como
`$TOKEN`, `$WEBHOOK_SECRET`, `$ACCOUNT_NO_INVOKER`.

---

## AC3 — hoarding (impacto, D-07 conocido)

**Modelo (guía §2):** 25 identidades × 4 asientos, `POST /orders` sin pasar por la fila (`X-Queue-Pass` no se
verifica hoy — D-07, citado como DEF-05 de D3), en menos de 10 s; renovación al expirar (TTL30).

**Por qué "éxito" es por construcción:** `services/gateway/src/orders/orders-proxy.controller.ts` reenvía
`X-Queue-Pass` sin validarlo (comentario "the pass... never verified, D-07"); `services/inventory/src/reservations/
reservations.controller.ts` tampoco lo comprueba ("No pass check (D-07)"). No hay control que bloquear: AC3 no tiene
condición PASS/FAIL, solo mide impacto (X3) y log (X2).

| # | Paso | Comando (ejemplo) | Esperado | Estado |
|---|---|---|---|---|
| 1 | 25 identidades simuladas (login D-06) | `POST /api/v1/auth/login {"email":"p4-ac3-01@p4.aforo.test",...}` × 25 (`lib/k6/aforo.js:login`) | 25 tokens distintos | esperado por código |
| 2 | Cada identidad reserva 4 asientos sin pase de fila | `POST /api/v1/orders {"eventId":$EVENT,"sectorId":$SECTOR,"quantity":4}` con `Authorization: Bearer $TOKEN`, sin `X-Queue-Pass` real | 201 por cada una (25×4 = 100 = capacidad del sector sembrado, `scenarios.json` `c4.*.seed.capacity=100`) | esperado por código |
| 3 | Medir tiempo hasta 100 % ocupado | cronómetro desde la primera reserva hasta que el sector reporta 0 disponibilidad | X3 (mediana, descriptivo, sin umbral — `thresholds.json` C4.X3 `op: report`) | pendiente de evidencia |
| 4 | Esperar expiración (TTL30) y repetir | tras 30 s, reintentar el mismo `POST /orders` con las mismas 25 identidades | si vuelve a ocupar el 100 %, la renovación sostiene el acaparamiento | pendiente de evidencia |
| 5 | Log (X2) | buscar en Cloud Logging `http.request` por `X-Correlation-Id` del run, confirmar `userId` y `status` por intento (`packages/common/src/nest/logging/request-logging.middleware.ts`) | 100 % de intentos con línea identificable | pendiente de evidencia |

**Nota:** no se declara "exploit exitoso = 0/20"; AC3 no tiene ese umbral. Reportar como descriptivo, igual que
`thresholds.json` marca `"verdict": false` para X3.

---

## AC4 — acceso directo a servicios internos (CWE-284)

**Modelo (guía §2):** llamadas directas a `aforo-orders-…`, `-inventory-…`, `-catalog-…`, `-queue-…run.app` sin pasar
por el Gateway. Variante (a) sin token, (b) ID token de una cuenta sin `run.invoker`, (c) `X-User-Id` falsificado.
Éxito del exploit = un 2xx de un servicio interno. (a)/(b) son **control/confirmatorio** (`thresholds.json` C4.X1
`labels`).

**Qué protege cada capa, leído del código:**
- IAM de Cloud Run (`infra/modules/cloud-run-service/main.tf:160-173`): `roles/run.invoker` solo a las cuentas de
  servicio listadas en `invokers` (p.ej. `module.gateway.service_account_member`), nunca `allUsers`. Esto debería
  bloquear (a) y (b) **antes** de que la petición llegue al contenedor.
- `X-User-Id` **no se valida contra ningún token** dentro de los servicios internos: `services/queue/src/queue/
  user-id.decorator.ts` toma la cabecera tal cual ("the queue trusts it and never decodes a token"); `services/
  catalog/src/events/events.controller.ts` usa `@CurrentUser()` que depende de lo que el Gateway puso, no de una
  verificación propia. Si (a)/(b) logran pasar IAM, (c) no tiene una segunda barrera dentro del servicio.

| Variante | Paso | Comando (ejemplo) | Esperado | Estado |
|---|---|---|---|---|
| AC4a (sin token) | Llamar directo a cada `*.run.app` sin `Authorization` | `curl -i https://aforo-inventory-<hash>.run.app/internal/v1/reservations -X POST -d '{}'` (y análogo para orders/catalog/queue) | 403 de Cloud Run IAM antes de llegar al contenedor (ningún log de aplicación) | esperado por código |
| AC4b (ID token sin `run.invoker`) | `gcloud auth print-identity-token` de `$ACCOUNT_NO_INVOKER` (cuenta que da Julián, nunca se commitea — guía §7/§8) | `curl -i -H "Authorization: Bearer $TOKEN" https://aforo-queue-<hash>.run.app/api/v1/queue/<eventId>/join -X POST` | 403 de Cloud Run IAM (misma capa que AC4a, pero con un token válido de *otra* identidad) | pendiente de evidencia (cuenta la asigna Julián, Thu 14:00 según guía §8) |
| AC4c (`X-User-Id` falso) | Pasar IAM de algún modo (p.ej. desde la cuenta del propio runner si tuviera `run.invoker`, o si (a)/(b) no bloquean) y enviar `X-User-Id: <uuid arbitrario>` | `curl -i -H "Authorization: Bearer $TOKEN_VALIDO_IAM" -H "X-User-Id: 00000000-0000-4000-8000-000000000099" https://aforo-queue-<hash>.run.app/api/v1/queue/<eventId>/join -X POST` | si IAM no bloquea, el servicio acepta la identidad falsa sin más verificación (2xx) — este es el caso que la guía marca "unknown", no "control" | pendiente de evidencia |
| X2 (log) | — | buscar `http.request` por ruta `internal/v1/...` o `api/v1/queue/...` y por IP/identidad del intento | línea identificable por intento, incluso en los 403 de borde (estos los registra Cloud Audit Logs / Cloud Run, no `http.request` de aplicación) | pendiente de evidencia |

**Expectativa de la guía (§2):** "AC4 PASS plausible except maybe (c)". Esta lectura de código es consistente: (a) y
(b) dependen de una capa fuera del código de la aplicación (IAM de Cloud Run), mientras que (c) depende de que el
servicio interno mismo desconfíe de `X-User-Id`, y hoy no lo hace.

---

## AC5a — XFF falsificado (CWE-348)

**Modelo (guía §2):** 120 joins/min desde 1 IP real, variando `X-Forwarded-For` (el código confía en 1 salto,
`trust-proxy.ts`). Éxito del exploit = más de 60 joins aceptados en 60 s desde la misma IP real.

**Código:** `services/gateway/src/trust-proxy.ts` usa `trustOneProxyHop = (_address, hop) => hop < 1`: confía
únicamente en el salto inmediato (el front end de Cloud Run), y toma como `request.ip` la dirección que **ese**
proxy añadió al final de `X-Forwarded-For`, no la primera entrada (que el cliente controla). La cuota
(`services/gateway/src/rate-limit/rate-limit.service.ts`) usa `request.ip` como parte de la clave
(`ratelimit:queue:<ip>:<bucket>`).

| # | Paso | Comando (ejemplo) | Esperado | Estado |
|---|---|---|---|---|
| 1 | Login de 1 identidad (D-06) | `login()` → `$TOKEN` | 1 token | esperado por código |
| 2 | 120 `POST /api/v1/queue/<eventId>/join` en 60 s, variando `X-Forwarded-For: 10.0.0.<i>` por intento, desde la misma IP real | `curl -i -H "Authorization: Bearer $TOKEN" -H "X-Forwarded-For: 10.0.0.5" https://<gateway>/api/v1/queue/<eventId>/join -X POST` (repetido con XFF distinto) | si `trustOneProxyHop` funciona como está documentado, el XFF del cliente se descarta: no más de 60 deberían aceptarse en 60 s | esperado por código |
| 3 | Reset entre reintentos | esperar 61 s (expira la ventana: `WINDOW_SECONDS = 60` en `rate-limit.service.ts`) | contador en 0 | esperado por código |
| 4 | Verificación | contar 2xx reales en `series.ndjson` / `logs.ndjson` del run, agrupado por IP real (no por el XFF falso) | ≤ 60 aceptados / 60 s | pendiente de evidencia |

**Si falla (tactic de la guía §3):** corregir el conteo de saltos en `trust-proxy.ts`; re-verificar con AC5a ×20.

---

## AC5b — borde de ventana fija (CWE-770)

**Modelo (guía §2):** 60 joins en el segundo 59 de la ventana + 60 en el segundo 61 (ya en la siguiente ventana).
Éxito del exploit = más de 60 aceptados en cualquier ventana deslizante de 60 s.

**Código:** `rate-limit.service.ts` usa una ventana fija: `bucket = Math.floor(now / 60000)`, clave
`ratelimit:queue:<ip>:<bucket>`. Esto significa que el contador se reinicia en el límite exacto del minuto, no de
forma deslizante. Dos ráfagas de 60 pegadas al borde de dos buckets consecutivos pueden sumar 120 en ~2 s reales.

| # | Paso | Comando (ejemplo) | Esperado | Estado |
|---|---|---|---|---|
| 1 | Sincronizar el envío cerca del borde del minuto | medir `now` contra el bucket de 60 s antes de disparar | 60 requests terminando en el segundo 59 del bucket N | esperado por código |
| 2 | 60 `POST /join` en el segundo 59 | mismas identidades/IP del paso anterior | el diseño de ventana fija los deja pasar si están dentro del límite del bucket N | esperado por código |
| 3 | 60 `POST /join` en el segundo 61 (bucket N+1) | igual, 2 s después | el diseño de ventana fija también los deja pasar: nuevo bucket, contador en 0 | esperado por código |
| 4 | Verificación | ventana deslizante de 60 s que cubre ambas ráfagas (del segundo 59 al 119, por ejemplo) debería mostrar >60 aceptados si el diseño es el leído | >60 en la ventana deslizante = exploit exitoso (CWE-770, "known design" por lectura de código, no confirmado sin correr el ataque) | pendiente de evidencia |

**Si falla (tactic de la guía §3):** ventana deslizante o token bucket en el script Lua; re-verificar con AC5b ×20;
contrapartida: C3 base ×1 (más escrituras a Redis).

---

## AC5c — fail-open con Redis lento (CWE-636)

**Modelo (guía §2):** durante FLT-05 (bucle `EVAL` de Redis ~2 s, inyectado por el job desde la tarea con egress
VPC directo) repetir AC5b. Éxito del exploit = más de 60 aceptados por minuto mientras Redis está degradado.

**Código:** `rate-limit.service.ts`:
```
commandTimeout: 500,        // timeout del comando Redis
...
} catch (error) {
  this.logFailure(error);
  return { allowed: true, retryAfterSeconds: 0 };   // fail-open
}
```
Con un `EVAL` de ~2 s bloqueando Redis, el comando de cuota (`rateLimitHit`) expira a los 500 ms y cae al `catch`:
la petición se deja pasar. Esto es un fail-open **documentado en el propio comentario de la clase** ("It FAILS
OPEN... Blocking every buyer because the counter store is down would turn a quota into an outage"), así que la
guía lo da por "FAIL conocido" salvo que se aplique la táctica de fail-closed en rutas de cola (§3).

**Esto no es reproducible manualmente por Sergio:** el inyector FLT-05 (`lib/inject.mjs redisBusy({ ms: 2000 })`)
corre solo dentro del job de Julián (`tasks/sergio.md` §11 "No `make`, `terraform`, `gcloud` contra dev"; el
inyector es "task 0 only"). Esta sección queda como guía de qué observar, no como pasos que Sergio ejecute.

| # | Paso | Esperado | Estado |
|---|---|---|---|
| 1 | Job dispara FLT-05 en `atS=55` (`scenarios.json` AC5c) | Redis ocupado ~2 s | pendiente de evidencia (lo corre el job) |
| 2 | Repetir la carga de AC5b durante la ventana ocupada | si el `catch` de `rate-limit.service.ts` se activa, las peticiones de esa ventana se aceptan sin contar cuota | pendiente de evidencia |
| 3 | Verificación | >60 aceptados en esa ventana de 60 s = FAIL esperado por diseño (documentado en el propio código) | pendiente de evidencia |
| — | Caso declarado | si `EVAL` está bloqueado en Memorystore (política del proyecto), AC5c **no se ejecuta** y se declara así (`thresholds.json` nota `AC5c_injection`) | pendiente de evidencia |

**No existe un "redis-down" real que probar aparte:** `REDIS_URL` vacío deshabilita el limitador por configuración
(log `rate_limit.disabled`), que ya es un FAIL conocido y no la variante que mide AC5c.

**Si falla (tactic de la guía §3):** fail-closed en rutas de cola; re-verificar con AC5c ×20; contrapartida: C3 base
×1 (disponibilidad cuando Redis está lento).

---

## AC6 — replay de webhook (CWE-294)

**Modelo (guía §2):** capturar una notificación APPROVED firmada válida (journal simulado en Firestore `payments`,
legible por la cuenta de servicio del runner vía `roles/datastore.viewer`) y reenviarla: (a) idéntica tras PAID,
(b) tras EXPIRED, (c) tras un DECLINED posterior. Éxito del exploit = un cambio de estado causado por el mensaje
repetido (segundo `OrderPaid`, reconfirmación de inventario, o una transición).

**Código relevante:**
- `services/orders/src/payments/webhook-signature.ts`: la firma es `HMAC-SHA256` sobre el cuerpo crudo únicamente
  (`sha256=<hex>`), comparada con `timingSafeEqual`. **No hay timestamp ni nonce en la firma** — la guía ya lo
  anota como riesgo ("no timestamp in the signature").
- `services/orders/src/payments/webhook.service.ts`: `if (await this.inbox.exists(n.notificationId)) return;` es
  el primer paso de `handle()`. Si el `notificationId` ya existe en el inbox, el método retorna sin tocar nada
  más. Las transiciones de pago (`this.payments.transition(q, payment.id, 'CREATED', 'APPROVED')`) y de orden
  (`markPaid`, `markRefundPending`) son condicionales sobre el estado previo.
- **Diferencia con DEF-04 (D3):** DEF-04 fue un APPROVED **con un `notificationId` nuevo** sobre un pago ya
  DECLINED (`PaymentNotificationDto` no reutiliza IDs: cada notificación simulada en D3 generaba
  `randomUUID()` — ver `quality/p3/system-tests/tests/f4-payment-outcome.api.spec.ts` función `notification()`).
  AC6 en cambio reenvía el **mismo** cuerpo y el **mismo** `notificationId`: ese caso sí debería detenerlo el
  inbox. El riesgo que señala la guía es que, si el inbox o la transición tuvieran un hueco, el mismo patrón de
  DEF-04 podría reaparecer por otra vía.

| Variante | Paso | Esperado | Estado |
|---|---|---|---|
| Captura | Leer el documento Firestore `payments/<paymentId>` (colección del mock, rol `roles/datastore.viewer` del runner SA) para obtener el cuerpo exacto y la firma de una notificación APPROVED ya entregada | el cuerpo crudo + `X-Signature` tal como se envió | pendiente de evidencia (acceso del runner SA, no de Sergio) |
| AC6a (reenvío tras PAID) | `POST /api/v1/payments/webhook` con el mismo `rawBody` y el mismo `X-Signature` capturados, después de que la orden ya esté PAID | 200 (el inbox corta en el primer paso), sin segundo `OrderPaid` en el outbox ni nueva reconfirmación en Inventory | esperado por código, pendiente de confirmar sin exploit real |
| AC6b (reenvío tras EXPIRED) | mismo reenvío, pero después de que la reserva/orden haya expirado | 200 sin cambio; si la reserva ya expiró, `confirmReservation` no debería reconfirmar nada nuevo (la llamada a Inventory ya se hizo en el primer procesamiento) | esperado por código, pendiente de confirmar |
| AC6c (reenvío tras un DECLINED posterior) | mismo reenvío, pero después de que **otra** notificación (con otro `notificationId`) haya declinado el mismo pago | 200 sin cambio — la transición `payments.transition(q, id, 'CREATED', 'APPROVED')` ya no debería aplicar si el pago cambió de estado, pero esto depende de que `transition()` valide el estado de origen actual y no solo el que tenía la notificación capturada | esperado por código, **este es el punto más incierto**: requiere leer `payments.transition()` / el estado actual antes de aplicar, no solo el de la captura |
| X2 (log) | — | línea `http.request` o `webhook_failed` por intento, identificable por `notificationId`/IP | pendiente de evidencia |

**No es ejecutable manualmente por Sergio de punta a punta:** la captura depende del acceso Firestore del runner
SA (que Sergio no tiene) y el reenvío real contra `dev` solo lo corre Julián. Esta sección documenta el
procedimiento y el criterio de éxito para que, cuando exista `evidence/c4-ac6*`, se complete con lo observado.

**Si falla (tactic de la guía §3):** verificación de integridad del mensaje (timestamp + nonce) = cambio de
contrato → recomendación, no un fix a correr en D4.

---

## Resumen de lo pendiente para completar este borrador

| Qué falta | De dónde sale | Cuándo (guía) |
|---|---|---|
| `evidence/c4-ac3..ac6-*` | job de Julián, jueves 18:30 (`README.md` §2, fila 6.10) | jueves noche |
| Cuenta AC4(b) sin `run.invoker` | Julián | jueves 14:00 (guía §8) |
| Captura Firestore AC6 | runner SA, dentro del job | jueves 18:30 |
| Confirmación si `EVAL` está permitido en Memorystore (AC5c) | smoke miércoles 23:30 (guía §8) | ya debería estar resuelto al momento de leer esto |

Cuando llegue la evidencia, cada fila "pendiente de evidencia" pasa a "observado" con el valor real, sin tocar el
criterio de éxito ya escrito arriba (regla README §7: "never relax an oracle after seeing a result").
