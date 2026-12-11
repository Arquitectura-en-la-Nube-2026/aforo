# P3 — EXP-A, FR-16 (§6), §3 y presentación · Daniel (presentador)

**Rama:** `quality/p3-daniel` (desde `origin/quality/p3`) · **PR a:** `quality/p3` (revisa Julián) ·
**Namespace propio:** `dev-daniel` · **Convenciones:** [`../README.md`](../README.md)

## 0. Flujo de trabajo, revisión y entorno
- **Flujo (como en D2):** rama propia `quality/p3-daniel` (desde `origin/quality/p3`) → código + corridas locales →
  PR a `quality/p3` → llenas **tus propias** subsecciones del informe (primero las filas de diseño; los veredictos y la
  evidencia cuando exista la corrida oficial), marcadas «Para revisión de Julián».
- **Revisión:** Julián revisa tu PR a `quality/p3` y tus cambios en el informe.
- **Entorno:** es **a demanda**. Pide a Julián en el chat del equipo una ventana de pruebas (lo enciende ~20 min antes
  y lo apaga después). Tu namespace es `dev-daniel`. Con el entorno apagado los tests salen **INCONCLUSIVE**: es lo
  esperado, no un fallo. URLs: web `https://aforo-web-131072608617.southamerica-east1.run.app`, gateway `https://aforo-gateway-131072608617.southamerica-east1.run.app`.

## 1. Rol y por qué
TC-F3-07 y `psp-journal.mjs` los implementó Julián; tú usas su salida.
Tu alcance son las partes que solo tú puedes hacer y que defiendes el sábado: la exploración de sesión/navegación
(EXP-A), la lectura del oráculo de FR-16, la base del diseño (§3) y tus diapositivas.

## 2. Alcance y plazos (todos el viernes)
| # | Entregable | Plazo |
|---|---|---|
| a | **EXP-A** → `quality/p3/exp-a-daniel.md` (PR propio a `quality/p3`) | vie 12:00 |
| c | **§3** del informe revisado | vie 12:00 |
| b | **Párrafo FR-16** en §6 del informe | vie 16:00 (después de la corrida oficial) |
| d | **Presentación** (borrador, con Juan José) | vie 20:00 |

### a. EXP-A (exploratoria, formato del Lab 3 §6)
- **Charter:** *explorar sesión y navegación — recarga y atrás/adelante entre la fila y la compra, enlaces directos a
  `/events/:id/buy`, cambio de comprador con la página abierta (continuidad de TC-C6-08) — para descubrir
  comportamientos no especificados o inconsistentes.* Es exploratoria: TC-C6-08 se observa, no se afirma como defecto.
- **Sesión:** 30 min en `dev-daniel`, con un comprador nuevo, en una ventana que abre Julián (pídela en el chat).
- **Registro:** `# | Qué hice | Observado | Esperado (fuente) | Clasificación (defecto, hueco del requisito o aceptable)`
  + debrief de 3 viñetas (insumo para §7.2).
- **No** son defectos (huecos deliberados): el pass de la fila no se verifica aguas abajo (D-07), login sin password
  (D-06), `OrderPaid` sin consumidor.

### b. Párrafo FR-16 (§6)
Con la salida de P2 (`quality/reports/p3/p2-*/`) y el veredicto del journal que te comparte Julián
(`fr16-journal.json`: `verdict`, `observedN`, `note`), escribe **un párrafo** en §6: veredicto; punto de observación =
journal del proveedor (el mock de pagos, sustituto de la PSP) como observación en la frontera, igual que el journal de
WireMock del Lab 3; riesgo residual (p. ej. N observado, HALF_OPEN, un solo CB por instancia de orders).
No necesitas acceso a GCP: solo lees los archivos.

### c. §3 Funcionalidades y requisitos
La tabla de riesgo y las fuentes de los FR ya están redactadas en el informe. Revísalas contra
`system-tests/requirements.ts` (registro oficial de FR, fuentes y [A]); corrige solo lo que esté mal y marca cada
cambio «Para revisión de Julián».

### d. Presentación (con Juan José)
Un solo HTML en `quality/p3/presentation/` con el estilo de
`git show origin/quality/p2:quality/p2/presentation/index.html`; texto de las diapositivas en español. Tus
diapositivas: selección basada en riesgo y requisitos; la historia del defecto de FR-05; el oráculo de FR-16.

## 3. Prompt para Claude Code (EXP-A)
```text
Repo aforo. Crea la rama quality/p3-daniel desde origin/quality/p3.
Crea quality/p3/exp-a-daniel.md con el registro de mi sesión exploratoria EXP-A (te pego mis notas):
charter, tabla # | Qué hice | Observado | Esperado (fuente) | Clasificación, y debrief de 3 viñetas.
El esperado sale de los requisitos (system-tests/requirements.ts, contracts/), nunca del código.
D-07, D-06 y OrderPaid sin consumidor son huecos deliberados, no defectos.
Commit docs(quality): EXP-A session log, push y PR a quality/p3 (lo revisa Julián).
```
