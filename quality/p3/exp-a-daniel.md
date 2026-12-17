# EXP-A: registro (exploración con script de Playwright, sin pagos)

Charter: explorar sesión y navegación para descubrir comportamientos no especificados o inconsistentes.
Entorno: web y gateway de `dev`. Compradores nuevos `tc-expa-*@qa.aforo`.
Namespaces: `dev-daniel` (pasos 1 a 9) y `base` (pasos 10 a 22), porque la fila de `dev-daniel` no funciona (ver #9).
Los textos "Esperado" salen de `apps/web/README.md` (reglas de cliente y decisiones) salvo que se indique otra fuente.
Sin ejecutar a mano: lo visual, el comportamiento en móvil y las pruebas con teclado.

| # | Hecho | Observado | Esperado (fuente) | ¿Defecto, hueco o aceptable? |
|---|---|---|---|---|
| 1 | Sin sesión, enlace directo a `/events/:id/buy` | Redirige a `/login?next=%2Fevents%2F…%2Fbuy` | Pantallas protegidas llevan a `/login` (README, regla 1) | Aceptable |
| 2 | Sin sesión, enlace directo a `/queue` y a `/orders` | Igual, con `next=` | Igual | Aceptable |
| 3 | Sin sesión, `/events/:id` | Se ve el detalle público, con "Iniciar sesión" | Ruta pública (README, tabla de pantallas) | Aceptable |
| 4 | Login de un comprador nuevo | Llega a `/`; la sesión queda en `localStorage` (`aforo.session`) | Sesión en `localStorage` (session.ts) | Aceptable |
| 5 | Recarga del catálogo con sesión | La sesión se conserva | Token de 8 h (session.ts) | Aceptable |
| 6 | Abrir `/login` con sesión iniciada | Muestra el formulario otra vez, con "Salir" visible arriba | No especificado | Hueco del requisito (menor): no hay regla para quien ya entró |
| 7 | Catálogo: tarjetas y controles de paginación | 20 tarjetas, 0 controles de paginación. La API informa `total = 61` | "Page 1 only" (catalog.page.ts); §7.2 "la home no pagina" | Hueco del requisito: 41 eventos de 61 no se pueden alcanzar desde la interfaz |
| 8 | `dev-daniel`: entrar a la fila del evento MAIN | Pantalla "No pudimos entrar a la fila" con código de seguimiento. La API responde 404 `NOT_FOUND` "Unknown event" | La fila acepta eventos publicados con venta abierta (FR de F1) | Aceptable: comportamiento documentado del entorno de prueba (ver nota 1) |
| 9 | `base`: unirse a la fila y esperar turno | Se admite; el pase queda en `sessionStorage` por comprador y evento | README, regla 2 | Aceptable |
| 10 | Recarga en la pantalla de la fila ya admitido | Sigue mostrando "Es tu turno" con cuenta regresiva (09:58) | No especificado | Aceptable |
| 11 | "Elegir mis entradas" y recarga en `/buy` | El pase sobrevive a la recarga (09:57) | README, regla 2 | Aceptable |
| 12 | Atrás desde `/buy` y luego Adelante | Atrás vuelve a la fila con "Es tu turno" y el contador sigue; Adelante vuelve a `/buy` | No especificado | Aceptable |
| 13 | Pestaña nueva, mismo comprador, enlace directo a `/buy` | "Necesitas pasar por la fila antes de comprar" | `sessionStorage` es por pestaña (README, "Two tabs") | Aceptable: está documentado (README, "Two tabs": el pase de una pestaña no lo encuentra otra) |
| 14 | Esa segunda pestaña entra a la fila | De inmediato muestra "Es tu turno" con 09:52 y entrega su propio pase | Cada pestaña se une y recibe su pase (README) | Aceptable |
| 15 | Pestaña B cierra sesión mientras la A está en `/buy` | La pestaña A salta sola a `/login` | Sesión compartida entre pestañas (README) | Aceptable |
| 16 | Pestaña B inicia sesión como comprador 2 (sin cerrar sesión) con la A abierta en `/buy` con el pase del comprador 1 | La pestaña A, sin recargar, muestra el nombre del comprador 2 en el encabezado y mantiene el formulario y la cuenta regresiva (09:55) del pase del comprador 1. Reservar funciona y la orden queda a nombre del comprador 2; el comprador 1 no tiene órdenes | "El pase pertenece a un comprador" (README, decisión "The pass belongs to a buyer") | **Defecto de interfaz** (DEF-05, ver nota 2) |
| 17 | Cerrar sesión y luego Atrás | Termina en `/login?next=…/queue`, sin mostrar contenido protegido | Pantallas protegidas no visibles sin sesión | Aceptable |
| 18 | `/events/<uuid inexistente>` y `/orders/<uuid>` sin sesión | "No encontramos este evento" y redirección a `/login` | README | Aceptable |

## Notas

1. **Fila de `dev-daniel`, `rehearsal` y `official`: comportamiento documentado del entorno.** Confirmado con Julián: después de la
   corrida oficial se hizo `make down`, que destruye Memorystore, y el encendido de hoy lo recreó. La proyección de la fila vive en
   Redis y se pierde con él (`services/queue/README.md`, línea 44); `make seed` re-emite solo el seed base y `p3-seed` solo los
   namespaces sembrados en esa ventana (`dev-daniel-b`). Por eso `base` responde 201 y los demás 404 "Unknown event". No es un
   defecto del producto. Observación para el harness: el criterio de entrada trata el 404 de `/queue/status` como "no estás en la
   fila", así que no detecta una proyección perdida; se mitiga re-sembrando en cada encendido (`make p3-up RUN=<ns>`).
2. **Cambio de comprador con la página abierta (TC-C6-08).** La pantalla de compra ya montada conserva el pase del
   comprador anterior en su estado, aunque cambie la sesión. Como el pase no se verifica aguas abajo (D-07, hueco
   deliberado), el servidor acepta la reserva. Lo que sí es de la interfaz: el comprador 2 compra sin haber pasado
   por la fila y la pantalla no reacciona al cambio de sesión (en el cierre de sesión sí lo hace, #15).

## Debrief para §7.2

- **Fila tras recrear Redis:** comportamiento documentado del entorno (nota 1); no va como defecto.
- **Cambio de comprador con la página abierta:** la pantalla de compra no revalida el pase cuando cambia la sesión;
  la reserva sale a nombre del segundo comprador con el pase del primero. Se apoya en el hueco D-07 pero la
  inconsistencia de interfaz es propia del cliente.
- **Catálogo sin paginación:** 41 de 61 eventos no se alcanzan desde la home (hueco de requisito; el número está inflado por los
  eventos de QA, pero el límite existe). El pase por pestaña está documentado: aceptable.

## Rastro de datos de prueba

- En `base` se creó 1 orden sin pagar (comprador `tc-expa-d-*`, Platea, 1 entrada); vence sola por TTL.
- No se pagó nada. No se tocó el repo ni `.github/`.