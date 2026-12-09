# P3 — Entorno, harness y protocolo (operador) · David

**Rama:** `quality/p3-david` (desde `origin/quality/p3`) · **PR a:** `quality/p3`, revisor Juan Esteban ·
**Operación:** [`../RUNBOOK.md`](../RUNBOOK.md) · **Convenciones del harness:** [`../README.md`](../README.md)

## 1. Rol y por qué
Eres el único con permisos de owner sobre `dev` (el resto tiene `roles/viewer`). Sin entorno encendido, datos
sembrados y protocolo no hay ni un veredicto: es un punto único de falla **aceptado** y mitigado con `official-spare`,
el RUNBOOK, P0/P1/P3 operables por cualquier viewer y Juan Esteban como backup del harness.

## 2. FR y TC propios
No escribes TC. **Ejecutas** F3 con falla (fase P2) y eres dueño del **criterio de entrada** (`systemAvailable` en
`system-tests/fixtures.ts`) y de la **matriz** (`system-tests/reporters/traceability.ts`).

Datos que siembras (por namespace; ids calculados desde el nombre con `shared/qa-ids.mjs`, forma v4):

| Slot | Venta | Sectores | Reglas |
|---|---|---|---|
| MAIN | OPEN (abrió hace 3 h, cierra en 20 d) | General 200; B1, B2, B3 cap 3 | max 4, TTL 480 s |
| TTL30 | OPEN | Palco 6, Mesa 10 | max 4, TTL 30 s |
| SCHED | abre en +40 d | General 10 | max 4, TTL 480 s |
| CLOSED | cerró hace 1 d | General 10 | max 4, TTL 480 s |

`official`, `official-spare` y `rehearsal` llevan `startsAt = now+21d` (página 1 del catálogo); `dev-<miembro>`
lleva `now+300d`. Límites de espera (`support/limits.ts`): admisión ≤ 25 s (2×5 s + cold start); PAID ≤ 20 s (se
registra, no se asierta); expiración ≤ TTL + 60 s; recuperación ≤ 90 s reintentando cada ≥ 5 s.

## 3. Archivos a tu cargo
`Makefile` (bloque P3), `quality/p3/seed/qa-seed.mjs`, `quality/p3/shared/qa-ids.mjs`, `quality/p3/tools/p3-check.mjs`,
`quality/p3/tools/no-sleep-guard.sh`, `system-tests/{playwright.config.ts,fixtures.ts,requirements.ts}`,
`system-tests/support/*`, `system-tests/reporters/traceability.ts`, `system-tests/helpers/pay-order.ts`, `RUNBOOK.md`.
Stubs de POs: agregas los métodos que pidan (firma + `notImplemented(...)`) y avisas a Juan Esteban.

## 4. Convenciones y Definition of Done
- Cambios de harness: PR a `quality/p3` con revisor Juan Esteban; `npm run typecheck:p3` y `npm run lint:p3` verdes.
- Nunca commitear `P3_WEBHOOK_SECRET` ni nada de Secret Manager. Todo cambio de GCP solo por `make` (`p3-up`, `fault`,
  `p3-down`), nunca `terraform apply` a mano ni la consola.
- Convenciones de los tests (las vigila el reporter): título con TC-ID, tags `[feature, …@FR-xx, @api|@ui]` (+ `@psp`,
  `@slow`, `@F3-fault`, `@F3-timeout|error|recover`), datos solo con `qa.slot(...)` y `buyer`/`twoBuyers`, oráculos
  relativos, cero sleeps, `// Oracle: FR-xx — …` por aserción, `test.fail()` + `// Known defect: …`.
- **INCONCLUSIVE** = sistema no disponible (API, slot, cola, web, fault mode). **NOT RUN (precondición)** = falta un
  insumo del harness (`P3_NS`, `P3_WEBHOOK_SECRET`, PO stub). Ninguno es FAIL.

## 5. Dependencias y cómo NO bloquear a nadie
- Si G0 se atrasa, nadie se detiene: con el namespace no sembrado los tests salen INCONCLUSIVE; los tests API de curso
  principal se ensayan con `P3_NS=base` (Concierto/Festival del seed de producto; **nunca pagar ahí**).
- F3 con falla se codifica ya con `fault=none` (INCONCLUSIVE por el criterio `@psp`) y se verifica en tu ensayo de P2.
- **Ventana congelada vie 13:30–15:00**: nadie corre `@psp` contra `dev`. Anúncialo en el canal.

### Checklist de hoy (mié)
- [ ] Billing activo, créditos y gasto (estimado ≈ US$5–9). Dev hoy responde 404 de Google en web y gateway: confirmar
      si es billing o servicios borrados; `make up` no basta si los servicios no existen.
- [ ] `make p3-check RUN=<ns>`: versión de las 6 unidades y del mock = `6ed614e` (fila `1 version` OK con gcloud).
- [ ] Condición de WIF para `quality/**` (habilita `P3_FAULT_OBSERVED` en el workflow).
- [ ] (Opcional) lectura de Firestore con viewer ("un pago por intento" en SC-1).
- [ ] `team_members` incluye las 5 cuentas (en especial Juan Esteban).
- [ ] `P3_WEBHOOK_SECRET` en GitHub Secrets, copiado de Secret Manager. **Obligatorio en G0.**

### Gates
| Gate | Cuándo | Qué haces |
|---|---|---|
| **G0** | mié noche | `make p3-up RUN=rehearsal`; `make p3-seed RUN=dev-david,dev-juan-esteban,dev-sergio,dev-cristian,dev-daniel,dev-juan-jose`; `docs/evidence/happy-path/purchase.cjs` compra en MAIN; el workflow corre por push |
| **G1** | jue 13:00 | harness, smoke, `payOrder()` y POs base verdes en Actions (revisas/mergeas PRs) |
| **G2** | jue 19:00–20:00 | ensayo de P2 en `rehearsal` (Juan José y Daniel presentes); `make p3-seed RUN=official,official-spare` con el entorno encendido |
| **Oficial** | vie 13:30 | P0–P4 (abajo) |

### Protocolo oficial (vie)
| Fase | Qué |
|---|---|
| P0 13:30 | `make p3-check RUN=official` (+ calentamiento: `GET /mock-gateway/checkout/<v4>` → 404 y un `GET /orders` autenticado; **nunca calentar con un pago**) |
| P1 14:00 | commit de `quality/p3/run.json` = `{"ns":"official","grep":"not @F3-fault","fault":"none","slow":true}` |
| P2 | `make fault MODE=timeout` → `p3-check` → run `@F3-timeout`; `MODE=error` → run `@F3-error` (incluye la serie de FR-16); `MODE=none` → `p3-check` → run `@F3-recover` (~10 min) |
| P3 | una re-ejecución de los fallos; un pass ahí se reporta *flaky* |
| P4 | `make p3-down CONFIRM=yes` (anunciado) → commit con el smoke → todo **INCONCLUSIVE** (Lab 3 E1.1) |

Tag `v1.0.0-p3` sobre el commit de la corrida oficial.

**Riesgo a validar en el ensayo de P2 (HALF_OPEN).** Tras la fase `timeout` el circuit breaker de orders puede quedar
abierto; al pasar a `error`, el primer intento cae en HALF_OPEN y lo reabre con **1** fallo, y la serie de FR-16
(TC-F3-07) mediría un N falso. En el ensayo se comprueba con el journal del mock (Daniel). Si ocurre, el orden
alternativo es: `timeout` → `none` + calentamiento + `@F3-recover` → `error` (TC-F3-07 **primero**, luego F3-04 y
F3-20) → `none` (+1 apply, ~2 min). **Tú decides en G2** y lo declaras en §5 del documento.

## 6. Prompt para Claude Code
```text
Trabajas en el repo aforo, rama quality/p3-david (créala desde origin/quality/p3 si no existe).
Lee quality/p3/README.md, quality/p3/RUNBOOK.md, quality/p3/tasks/david.md y
quality/p3/system-tests/{fixtures.ts,requirements.ts,support/,helpers/,pages/}.
Tarea: mantenimiento del harness P3. Aplica los comentarios de revisión que te pegue, agrega a los
stubs de pages/ los métodos que pidan (firma + notImplemented, sin implementar), y ajusta
tools/p3-check.mjs o seed/qa-seed.mjs solo si te lo pido explícitamente.
Límites: no toques código de producto (services/, apps/, functions/, infra/, migraciones) ni .github/;
no corras make, gcloud ni terraform (eso lo hago yo a mano); inglés en código, comentarios y commits;
Conventional Commits (test(quality): … / chore(quality): …); nunca escribas secretos en archivos.
El esperado de cualquier oráculo sale del FR/contrato, nunca del código del producto.
Verificación: npm run typecheck:p3, npm run lint:p3, npm run test:p3:list; si cambias el seed,
node quality/p3/seed/qa-seed.mjs --ns rehearsal --dry-run --print-ids.
Push y PR a quality/p3 con revisor Juan Esteban. Resumen final: archivos tocados y resultado de cada
verificación (sin pegar logs largos).
```

## 7. Secciones del documento a cargo
- **§1 Equipo (0,3 p.)**: integrantes y rol de cada uno.
- **§2 Sistema (0,7 p.)**: Aforo; URL del repo en `6ed614e` y tag `v1.0.0-p3`; frontera (web, `/api/v1`, checkout del
  mock), actores (comprador, PSP, tiempo, organizador solo como setup) y sistemas externos (la PSP, sustituida por el
  mock del propio producto).
- **§5 Implementación y ejecución (con Juan Esteban, ≤ 2,5 p.)**: tu parte = entorno (`make p3-up`, `p3-check`),
  control de datos (namespace, ids v4 deterministas, compradores únicos, oráculos relativos, restauración = aislamiento),
  criterio de entrada, protocolo (tabla de 5 filas), diferencias con producción (TTL 30 s, `startsAt` futuros, fault
  mode cambiado en P2, orders con 1 instancia = 1 CB, rate limit → `workers=1`, runner fuera de región, mock = doble
  del producto) y la decisión sobre el orden de P2. Armas y subes el PDF `team-E-p3`.

## 8. Calendario
| Medio día | Qué |
|---|---|
| Mié tarde | Checklist de hoy; revisar guías |
| Mié noche | Seed y namespaces → **G0** |
| Jue mañana | Revisar/mergear PRs de harness → **G1 13:00** |
| Jue tarde | Ensayo de P2 a las 19:00 (decide el orden); seed `official`, `official-spare` → **G2 20:00** |
| Jue noche | §2 |
| Vie mañana | §5; preparar el tag |
| Vie tarde | **P0–P4** 13:30–15:00; congelar documento 18:00; PDF antes de las 22:00 |
| Sáb | Demo opcional (`make p3-up` otra vez si hace falta) |
