# P3 — Registro de EXP-B · Juan José Medina

**Estado:** preparado, pendiente de ejecución.  
**Entorno:** Aforo `dev`, namespace `dev-juan-jose`, PSP simulada en modo `none`, salvo la fila 5.  
**Duración:** 30 minutos en una ventana coordinada con Julián y fuera de la franja congelada.  
**Revisión:** Julián. Los defectos se reportan en §7.1 y los problemas de requisitos en §7.2.

## Charter

Explorar rechazo de pago (Decline), reintentos, doble clic en Reservar y Pagar, Atrás desde el checkout, Mis pedidos y pago degradado. Buscar pedidos duplicados, decrementos de cupo repetidos o estados inconsistentes. Observar la UI y las respuestas de la API pública en DevTools, registrando `orderId`, `paymentId`, `Idempotent-Replayed` y `correlationId` cuando corresponda.

Usar el evento QA MAIN y reservar TTL30 para explorar la expiración. Usar un comprador QA distinto por fila porque FR-10 bloquea una segunda reserva activa del mismo comprador para el evento. Registrar comprador, evento, sector y disponibilidad inicial. Las filas 1–4 son ideas de partida. Agregar filas según lo que surja y clasificar cada observación como defecto, hueco del requisito o comportamiento aceptable.

| # | Hecho | Observado | Esperado (fuente) | Clasificación |
|---|---|---|---|---|
| 1 | Doble clic en Reservar sobre el mismo intento. Comparar Mis pedidos y disponibilidad. | Pendiente | Una sola orden activa y un solo decremento. El reintento del mismo intento reutiliza `Idempotency-Key` (FR-10, FR-11 y [web, regla 4](../../apps/web/README.md)). | Pendiente |
| 2 | Doble clic en Pagar sobre el mismo intento. Comparar las respuestas POST del navegador. | Pendiente | Mismo `paymentId` y `Idempotent-Replayed: true` en el segundo POST ([convenciones](../../contracts/conventions.md) y [web, Payment key](../../apps/web/README.md)). | Pendiente |
| 3 | Decline, mensajes de la UI («confirmando tu pago», «no vemos tu pago»), detalle en Mis pedidos y reintento. Variante: conservar el checkout del primer intento en otra pestaña, crear el segundo intento y aprobar ambos en el mock. | Pendiente | La orden sigue `PENDING_PAYMENT` tras el rechazo, el reintento crea un pago nuevo y hay una sola transición a `PAID` (FR-18 y FR-19). El destino del segundo `APPROVED` de la variante queda abierto en los requisitos (D1 TC-C4-09). | Pendiente |
| 4 | Atrás desde el checkout sin confirmar y contraste entre detalle y Mis pedidos. Explorar el vencimiento en TTL30. | Pendiente | Antes de vencer se conserva la orden `PENDING_PAYMENT`. Al vencer, la orden pasa a `EXPIRED`, se restituye el cupo y la UI deja de ofrecer Pagar (FR-17 y FR-23). | Pendiente |
| 5 | Pago degradado. Coordinar con David cinco minutos al final de la fase `error` del ensayo P2, después de TC-F3-07, TC-F3-04 y TC-F3-20, porque el circuito es compartido. Observar el panel genérico, `correlationId`, Mis pedidos y el detalle. Reintentar tras volver a `none`. | Pendiente | La orden queda `PENDING_PAYMENT` durante la falla y, tras la recuperación, un intento nuevo usa una clave nueva y llega al checkout (FR-15). | Pendiente |

## Evidencia de la sesión

| Campo | Valor |
|---|---|
| Fecha, hora, duración y revisión desplegada | Pendiente |
| Identificadores de orden y pago, capturas o trazas por recorrido | Pendiente |
| Recorridos que quedaron pendientes y precondición faltante | Pendiente |

## Debrief

- **Duplicidad y cupos:** pendiente.
- **Rechazo, reintento y degradación:** pendiente.
- **Navegación, expiración y Mis pedidos:** pendiente.

Fuentes: [guía de Juan José](tasks/juan-jose.md), [registro de requisitos](system-tests/requirements.ts), [protocolo P3](RUNBOOK.md) y [máquinas de estados](../../docs/architecture/state-machines.md).
