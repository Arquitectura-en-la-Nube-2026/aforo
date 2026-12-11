# P3 — Registro de EXP-B · Juan José Medina

**Estado:** recorridos normales y pago degradado ejecutados. La degradación fue conforme a FR-15; la recuperación no entró en la ventana de la sesión (se verifica con TC-F3-06).  
**Entorno:** Aforo `dev`, namespace `dev-juan-jose`, PSP simulada en modo `none`, salvo la fila 5.  
**Duración:** 30 minutos en una ventana coordinada con Julián y fuera de la franja congelada.  
**Revisión:** Julián. Los defectos se reportan en §7.1 y los problemas de requisitos en §7.2.

## Charter

Explorar rechazo de pago (Decline), reintentos, doble clic en Reservar y Pagar, Atrás desde el checkout, Mis pedidos y pago degradado. Buscar pedidos duplicados, decrementos de cupo repetidos o estados inconsistentes. Observar la UI y las respuestas de la API pública en DevTools, registrando `orderId`, `paymentId`, `Idempotent-Replayed` y `correlationId` cuando corresponda.

Usar el evento QA MAIN y reservar TTL30 para explorar la expiración. Usar un comprador QA distinto por fila porque FR-10 bloquea una segunda reserva activa del mismo comprador para el evento. Registrar comprador, evento, sector y disponibilidad inicial. Las filas 1–4 son ideas de partida. Agregar filas según lo que surja y clasificar cada observación como defecto, hueco del requisito o comportamiento aceptable.

| # | Hecho | Observado | Esperado (fuente) | Clasificación |
|---|---|---|---|---|
| 1 | Doble clic en Reservar sobre el mismo intento. Comparar Mis pedidos y disponibilidad. | Un solo POST 201 y un pedido en Mis pedidos. Control B1: cupo 3 → 2, repetición con la misma clave devolvió 201, el mismo orderId y `Idempotent-Replayed: true`. El cupo quedó en 2. | Una sola orden activa y un solo decremento. El reintento del mismo intento reutiliza `Idempotency-Key` (FR-10, FR-11 y [web, regla 4](../../apps/web/README.md)). | Aceptable en el control. |
| 2 | Doble clic en Pagar sobre el mismo intento. Comparar las respuestas POST del navegador. | Un solo POST 201 y un checkout. Control B2: se repitió el POST con la misma clave y cuerpo. La API devolvió 201, el mismo paymentId y `Idempotent-Replayed: true`. | Mismo `paymentId` y `Idempotent-Replayed: true` en el segundo POST ([convenciones](../../contracts/conventions.md) y [web, Payment key](../../apps/web/README.md)). | Aceptable en el control. |
| 3 | Decline, mensajes de la UI («confirmando tu pago», «no vemos tu pago»), detalle en Mis pedidos y reintento. Variante: conservar el checkout del primer intento en otra pestaña, crear el segundo intento y aprobar ambos en el mock. | Tras Decline apareció «Todavía no vemos tu pago» y Mis pedidos mostró Pago pendiente. Un intento con otro paymentId terminó en Pago confirmado. En la variante, los dos checkouts devolvieron 302 al mismo pedido y la UI mostró una sola entrada pagada. El destino del segundo pago no se pudo establecer desde la frontera. | La orden sigue `PENDING_PAYMENT` tras el rechazo, el reintento crea un pago nuevo y hay una sola transición a `PAID` (FR-18 y FR-19). El destino del segundo `APPROVED` de la variante queda abierto en los requisitos (D1 TC-C4-09). | Reintento aceptable. Hueco de requisito para el segundo APPROVED. |
| 4 | Atrás desde el checkout sin confirmar y contraste entre detalle y Mis pedidos. Explorar el vencimiento en TTL30. | Atrás volvió a `/pay`. Mis pedidos mostró Vencido. En el control de Mesa el cupo 10 → 9 → 10 quedó restituido. En otro control TTL30, el detalle cargado mostró «La reserva venció» y no ofreció Pagar (orden `2a753267-4677-4e02-9489-59f4aa86a1f4`). | Antes de vencer se conserva la orden `PENDING_PAYMENT`. Al vencer, la orden pasa a `EXPIRED`, se restituye el cupo y la UI deja de ofrecer Pagar (FR-17 y FR-23). | Aceptable en los controles. |
| 5 | Pago degradado. Coordinar con David cinco minutos al final de la fase `error` del ensayo P2, después de TC-F3-07, TC-F3-04 y TC-F3-20, porque el circuito es compartido. Observar el panel genérico, `correlationId`, Mis pedidos y el detalle. Reintentar tras volver a `none`. | En `error`, `POST /payment-intents` devolvió 503 `PAYMENT_UNAVAILABLE`. El panel genérico mostró el mismo `correlationId` y el pedido siguió como Pago pendiente en el detalle y Mis pedidos. Los reintentos siguientes, incluida una serie acotada de 11 en 90 s, también devolvieron 503: el modo seguía en `error` (ventana de 22:17 a 23:08, registro del ensayo P2). No se abrió el checkout. | La orden queda `PENDING_PAYMENT` durante la falla y, tras la recuperación, un intento nuevo usa una clave nueva y llega al checkout (FR-15). | Degradación conforme a FR-15. La recuperación no se observó porque el modo de falla seguía activo; no es un hallazgo. La recuperación pasó en TC-F3-06 (ensayo P2). |

## Evidencia de la sesión

| Campo | Valor |
|---|---|
| Fecha, hora, duración y revisión desplegada | 10-dic-2026, hora de Bogotá. Filas 1–4 en modo `none`, cerradas a las 20:48; fila 5 de 22:22 a 22:26, dentro de la ventana `error` del ensayo P2. Unos 30 min en total. Revisión 35b7cbb (p3-check del ensayo). |
| Identificadores de orden y pago | Reserva por doble clic: `f241bcd2-baf8-48c4-a107-50d70ecb48c2`. Control B1: `8cf84050-531f-4033-b573-c8f0e64b7aed`. Control B2, pago: `cf0bfe01-0a15-487f-a765-9e3fb7b8d0f3`. Decline y reintento: `601b995b-8b35-43f6-91a1-65d6bacd8ba6` → `4553a3ab-1b4f-4f85-aba8-ed74e3764fc5`. Variante de dos checkouts, orden: `f66562fa-1a8f-4ce9-b948-3e26273f4f79`. TTL30 y cupo, orden: `804865a6-0429-4004-9f09-97cc0a94ccdf`. |
| Recorridos que quedaron pendientes y precondición faltante | Ninguno. |
| Fila 5 · Evidencia de P2 | 11-dic-2026, aprox. 03:22–03:26 UTC. Orden `6bf51943-86da-4015-98aa-7ace45b3ca18`. `correlationId` en `error`: `2cc6917c-f035-4fb9-8101-656d06795321`. Primer 503 de la serie de reintentos: `bb0dc79b-b263-4fc7-9f44-13243c25b598`. Serie acotada, primer y último 503: `0925aa4e-39f5-4451-a015-9b90cb7d213e` y `a49961d1-7854-4e75-95c5-6a1d236f1028`. Un intento previo del navegador agotó la espera de navegación y quedó sin código HTTP comprobado. |

## Debrief

- **Duplicidad y cupos:** los controles de repetición devolvieron los mismos identificadores. Reserva B1 descontó un solo cupo.
- **Rechazo y reintento:** la UI mostró que aún no veía el pago y permitió un intento que terminó confirmado. El segundo `APPROVED` de la variante requiere un criterio explícito sobre el destino de ese pago. En P2 se reprodujo la degradación esperada: 503 con correlationId y la orden pendiente. Los reintentos cayeron dentro de la ventana `error`, así que la recuperación queda a cargo de TC-F3-06.
- **Navegación y expiración:** Atrás volvió a la pantalla de pago. Tras el vencimiento, el pedido apareció Vencido en Mis pedidos y la disponibilidad de Mesa volvió al valor inicial.

Fuentes: [guía de Juan José](tasks/juan-jose.md), [registro de requisitos](system-tests/requirements.ts), [protocolo P3](RUNBOOK.md) y [máquinas de estados](../../docs/architecture/state-machines.md).
