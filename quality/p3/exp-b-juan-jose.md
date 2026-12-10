# P3 — Registro de EXP-B · Juan José Medina

**Estado:** preparado, pendiente de ejecución.
**Entorno:** Aforo `dev`, namespace `dev-juan-jose`, PSP simulada en modo `none`.
**Duración:** 30 minutos, en la ventana de dev coordinada con Julián y fuera de la franja congelada.
**Revisión:** Julián. Los hallazgos observados se resumen en §7.2 del informe.

## Charter

Explorar si acciones repetidas o cambios de navegación durante la reserva y el pago producen pedidos duplicados, consumen cupos de más o dejan estados inconsistentes. Usar compradores y datos QA. Antes de cada recorrido, anotar comprador de prueba, evento, sector y disponibilidad inicial. Usar una orden nueva cuando el recorrido anterior pueda alterar el estado.

| # | Hecho previsto | Observado | Esperado (fuente) | Clasificación |
|---|---|---|---|---|
| 1 | En la compra, pulsar Reservar dos veces sobre el mismo intento. Comparar Mis pedidos y la disponibilidad del sector. | Pendiente | Una sola orden y un solo descuento por la cantidad elegida. FR-06 y FR-11. | Pendiente |
| 2 | En una orden pendiente, pulsar Pagar dos veces sobre el mismo intento. Comparar las intenciones o checkouts que aparezcan. | Pendiente | La misma clave reproduce el resultado de la intención. El checkout muestra el total de la orden. FR-14 y `contracts/conventions.md`. | Pendiente |
| 3 | Rechazar el pago en el checkout. Consultar el detalle y Mis pedidos. Volver a pagar y aprobar el nuevo intento. | Pendiente | Tras el rechazo, la orden sigue PENDING_PAYMENT. El reintento crea un pago nuevo. Tras la aprobación, la orden se muestra PAID en el detalle y Mis pedidos. FR-18 y FR-19. | Pendiente |
| 4 | Abrir el checkout sin confirmar el pago y volver con Atrás. Recargar el detalle y consultar Mis pedidos. | Pendiente | Dentro de la vigencia, la orden sigue PENDING_PAYMENT y conserva su ID. Si vence, verificar EXPIRED y la restitución del cupo según FR-23. | Pendiente |

## Evidencia de la sesión

| Campo | Valor |
|---|---|
| Fecha, hora y revisión desplegada | Pendiente |
| Identificadores de orden y pago, capturas o trazas por caso | Pendiente |
| Casos que no pudieron ejecutarse y su precondición | Pendiente |

## Debrief para §7.2

- **Duplicidad:** pendiente de comparar pedidos, intenciones y disponibilidad.
- **Rechazo y reintento:** pendiente de contrastar estados e identificadores.
- **Navegación y consistencia:** pendiente de comparar checkout, detalle y Mis pedidos. Clasificar cada diferencia reproducida como defecto, problema de requisito o comportamiento aceptable.

Fuentes: [guía de Juan José](tasks/juan-jose.md), [registro de requisitos](system-tests/requirements.ts), [protocolo P3](RUNBOOK.md), [convenciones](../../contracts/conventions.md) y [máquinas de estados](../../docs/architecture/state-machines.md).
