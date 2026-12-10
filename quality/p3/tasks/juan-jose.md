# P3 — DT de F3, §6 Adecuación, §7.2 y EXP-B · Juan José (presentador)

**Rama:** `quality/p3-juan-jose` (desde `origin/quality/p3`) · **PR a:** `quality/p3` (revisa Julián) · **Namespace propio:** `dev-juan-jose`
· **Convenciones:** [`../README.md`](../README.md)

## 0. Flujo de trabajo, revisión y entorno
- **Flujo (como en D2):** rama propia `quality/p3-juan-jose` (desde `origin/quality/p3`) → código + corridas locales →
  PR a `quality/p3` → llenas **tus propias** subsecciones del informe (primero las filas de diseño; los veredictos y la
  evidencia cuando exista la corrida oficial), marcadas «Para revisión de Julián».
  Si no tienes código, tu PR lleva lo que commitees (p. ej. el registro de EXP-B); el borrador de §6 pasa a tus
  subsecciones del informe.
- **Revisión:** Julián revisa tu PR a `quality/p3` y tus cambios en el informe.
- **Entorno:** es **a demanda**. Pide a Julián en el chat del equipo una ventana de pruebas (lo enciende ~20 min antes
  y lo apaga después). Tu namespace es `dev-juan-jose`. Con el entorno apagado los tests salen **INCONCLUSIVE**: es lo
  esperado, no un fallo. URLs: web `https://aforo-web-131072608617.southamerica-east1.run.app`, gateway `https://aforo-gateway-131072608617.southamerica-east1.run.app`.

## 1. Rol y por qué
F3 Iniciar pago es la regla con más condiciones en conflicto (fault mode × estado de la orden × circuit breaker global;
impacto muy alto; historial D1 C5 y E-06). Y §6 es donde se evalúa el análisis: la entrega dice que "no hay umbral
mínimo: se evalúa el análisis".

## 2. FR y diseño propios
No codificas TC: eres **dueño del diseño de F3** (Cristian lo codifica; TC-F3-07 es de Daniel).

| FR | Texto | Fuente | [A] |
|---|---|---|---|
| FR-14 | Pagar una orden `PENDING_PAYMENT` → checkout con monto = `totalCents` | orders.yaml; acceptance 7 | |
| FR-15 | PSP fallando → 503 `PAYMENT_UNAVAILABLE`, error genérico con `correlationId`, orden sigue `PENDING_PAYMENT`; recuperada la PSP, un intento nuevo llega al checkout | D-18; E-06; web README regla 5 | |
| FR-16 | Tras N fallos (N = 5) el circuito abre: los intentos siguientes responden 503 sin llamar a la PSP | D-18 | parcial ("llamadas") |
| FR-17 | Orden no `PENDING_PAYMENT` → 409 `RESERVATION_EXPIRED`; la UI no ofrece pagar | orders.yaml:94-97; web README | |

**DT de F3** — condiciones: C1 fault mode de la PSP {none, error, timeout}; C2 estado de la orden {PENDING_PAYMENT,
EXPIRED, PAID}; C3 hubo una falla previa (CB abierto o recién cerrado). Acciones: A1 201 + checkout con monto; A2 503
`PAYMENT_UNAVAILABLE` + `correlationId`, orden sin cambio; A3 409.

| Regla | C1 | C2 | C3 | Acción | TC |
|---|---|---|---|---|---|
| R1 | none | PENDING | no | A1 | TC-F3-01 |
| R2 | error | PENDING | – | A2 | TC-F3-04 (API), TC-F3-20 (UI) |
| R3 | timeout | PENDING | – | A2 | TC-F3-05 |
| R4 | – | EXPIRED | – | A3 `RESERVATION_EXPIRED` | TC-F3-02 |
| R5 | – | PAID | – | A3 | TC-F3-03 |
| R6 | none | PENDING | sí | A1 tras reintentos (cada ≥ 5 s, ≤ 90 s, tiempo registrado) | TC-F3-06 |
| (serie) | error × M=8 | PENDING | – | A2 en todos; desde k sin llamadas a la PSP (FR-16) | TC-F3-07 |

Por qué no hay más reglas factibles en la frontera: el contrato responde 409 a una orden no `PENDING_PAYMENT` sin
depender de la PSP (R4, R5 colapsan C1 y C3); `REFUND_PENDING` no es alcanzable al iniciar pago sin pasar por F4; el estado interno del CB no es
observable (solo su efecto: 503 sin llamadas, FR-16 por el journal).

**Riesgo HALF_OPEN (validar en el ensayo de P2, jue 19:00, y presente en P2 oficial).** Tras `timeout` el CB puede
quedar abierto; al pasar a `error` el primer intento cae en HALF_OPEN y lo reabre con 1 fallo → TC-F3-07 mediría un N
falso. Si el journal del ensayo lo muestra, David usa el orden alternativo: `timeout` → `none` + calentamiento +
`@F3-recover` → `error` (TC-F3-07 primero, luego F3-04 y F3-20) → `none`.

## 3. Archivos
- La DT de F3 (§2) es la entrada de Cristian: él la codifica y Julián revisa su PR. Tú no revisas PRs de otros.
- Borrador de §6 en un archivo **local no commiteado** (p. ej. `~/p3-s6-draft.md`) a partir de
  `quality/reports/p3/traceability.md`.

## 4. Convenciones y Definition of Done
- La DT y la tabla de TC del documento usan los mismos IDs y tags que el código (`@F3`, `@FR-xx`, `@psp`, `@F3-fault`,
  `@F3-timeout|error|recover`). F3-06 lleva **solo** `@FR-15`.
- **DoD**: DT en §4 F3 con condiciones, acciones y justificación; §6 y §7.2 completos en tus subsecciones del informe,
  marcadas para revisión de Julián; tus secciones cumplen el checklist de la entrega (abajo).

## 5. Dependencias y cómo NO bloquearte
- §6 se redacta con la matriz de cualquier corrida (local o de Actions) y se actualiza con los números oficiales (vie
  15:00–18:00). INCONCLUSIVE y NOT RUN no son FAIL: van en la matriz como tales.
- F3 con falla solo se verifica en el ensayo de P2 (jue 19:00, `rehearsal`) y en P2 oficial. **Ventana congelada vie
  13:30–15:00**: nadie corre `@psp`.

**EXP-B (charter, 30 min, `dev-juan-jose`, fuera de la ventana congelada).** *Explorar decline, reintentos, doble clic
en Reservar/Pagar, botón atrás desde el checkout y Mis pedidos para descubrir estados inconsistentes o duplicados.*
Registro: `# | Hecho | Observado | Esperado (fuente) | ¿Defecto, hueco del requisito o aceptable?`; debrief de 3 viñetas
para §7.2. **No** son defectos: D-07 (pass no verificado), D-06 (login sin password), `OrderPaid` sin consumidor.

## 6. Prompt para Claude Code
```text
Repo aforo, rama quality/p3-juan-jose (créala desde origin/quality/p3; solo lectura del código).
Lee quality/p3/README.md y quality/p3/tasks/juan-jose.md (DT de F3 en §2).
1) Redacta un borrador de §6 Adecuación en ~/p3-s6-draft.md (archivo local, NO lo commitees) a partir
   de quality/reports/p3/traceability.md: matriz FR -> nº de tests -> veredictos; FR sin verificar;
   profundidad por riesgo (F2/F4 alta vs F1/F3/F5 media, con nº de TC y técnicas); tabla de 4 filas
   parte no verificada · motivo · evidencia de otro nivel (D1/D2) · residual; "cobertura = extensión,
   no fuerza". En español.
Límites: no toques producto, tests ni .github/; no corras make, gcloud, terraform ni los tests @psp.
Resumen final: ruta del borrador.
```

## 7. Secciones del documento a cargo
**§6 Adecuación (2 p.)**: matriz del reporter (FR → nº de tests → veredictos; FR sin verificar); profundidad por riesgo
(F2 16 TC y F4 11 TC con EP/BVA/DT/ST vs F1 7, F3 8, F5 4; SC 2); tabla de 4 filas como mínimo:

| Parte no verificada | Motivo | Evidencia de otro nivel | Residual |
|---|---|---|---|
| "Un solo `OrderPaid`" | No observable en la frontera (nadie lo consume) | D1/D2 (outbox, inbox) | Medio |
| Latencia ≤ 50 ms con el CB abierto | No funcional (fuera de alcance) | — | Bajo |
| FR-16 | Oráculo semiautomático (journal del mock) | D1 C5; E-06 | Medio |
| Funcionalidades no seleccionadas (Login, Catálogo, Mis pedidos) | Impacto medio, sin dinero; solo atravesadas | D1/D2 | Bajo |

Cierre: "cobertura = extensión, no fuerza".
**§7.2 (con Daniel)**: orden SOLD_OUT vs LIMIT; tolerancia de expiración; "5 fallos" llamadas vs intentos; "Decline no
notifica" vs webhook DECLINED; "un solo `OrderPaid`"; la home no pagina; reducción silenciosa de la cantidad al
refrescar; cambio de comprador con la página abierta; + EXP-A/EXP-B.
**Checklist de la entrega** (autoverificación de **tus** secciones; no revisas el trabajo de otros):

| Requisito de la entrega | Qué lo satisface | Riesgo de hacerlo mal |
|---|---|---|
| ≥ 5 funcionalidades por riesgo | Descomposición funcional; riesgo = impacto × probabilidad | Elegir por componente o facilidad; no explicitar el razonamiento |
| FR comprobables con fuente; asunciones marcadas | Propiedad observable con criterio; fuentes | FR vagos; no marcar los reconstruidos |
| Cursos principal + excepción | Cada F con 01 + ≥ 2 de excepción | Solo happy path |
| ≥ 1 técnica EP/BVA/ST/DT | Clases, bordes, estados, reglas mostrados | Nombrar la técnica sin mostrar el diseño |
| 2 escenarios encadenados | SC-1 workflow + cross-system; SC-2 cross-actor | Un solo flujo largo; pasos que no encadenan |
| Campos del TC | ID, funcionalidad, FR, técnica, entradas, esperado | Faltan entradas o un esperado decidible |
| Un comando + control de datos | `make p3-up`; namespace, ids, aislamiento, determinismo, restauración | Diferencias con producción sin registrar |
| UI con Playwright + Page Object + esperas observables | POs, `waitForResponse`, guard anti-sleep | `sleep`; selectores en el test |
| Tag por FR | Tags + reporter de trazabilidad | Tags inconsistentes con el documento |
| Inconclusive si no hay sistema | `systemAvailable`; P4 con todo INCONCLUSIVE | Reportarlo como fail |
| Matriz + FR sin verificar | §6 con riesgo residual | Solo porcentajes |
| Defectos + problemas de requisitos | §7.1 y §7.2 con exploratorias | Omitir los problemas de requisitos |

**Presentación** (sábado, con Daniel): riesgo → FR → diseño → entorno/datos → matriz → hallazgos → riesgo residual.

## 8. Calendario
| Medio día | Qué |
|---|---|
| Mié tarde | DT de F3 (esta guía) con Cristian |
| Mié noche | Charters |
| Jue mañana | EXP-B (30 min) |
| Jue tarde | §6 parcial; ensayo de P2 19:00 (riesgo HALF_OPEN) |
| Jue noche | Presentación v1 con Daniel |
| Vie mañana | §7.2 |
| Vie tarde | P2 oficial (presente); §6 con números oficiales antes de las 18:00 |
| Sáb | Presentan |
