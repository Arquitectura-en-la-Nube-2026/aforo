# team-E-p2 report style guide (follow it when filling your unit)

Mirrors the Delivery 1 report (team-E-p1). The Google Doc already carries the styles; type inside the existing
tables and paragraphs and they inherit them. Paste with Ctrl+Shift+V so the font stays Quattrocento Sans.

## Language and naming
- Report text in Spanish; keep English technical terms, in parentheses the first time when a Spanish word exists:
  "inyección de fallas (fault injection)". Code names stay as in the repo: `orders`, `POST /internal/v1/reservations`, `totalCents`.
- Units: "S<n> · <parts>" with a middle dot. Connectors: K# as in the §3 connector table. Cases: TC-S<n>-nn,
  identical to the test name prefix.
- Assumptions: A0–A8 from `quality/p2/README.md`. A clause taken only from code ends with "[A]" plus file:line in the
  Fuente cell (D1 wrote "Código: supuesto"; here "[A] db.service.ts:24").

## Tables (never merge cells or add columns)
- §3 Conector | Componentes que une | Tipo | Interfaz — one row per K# (Sergio).
- §3 Sub-estructura | Componentes | Conectores | Fuera de la frontera (sustituido) | Razón de selección (riesgo) — S1–S5.
- §4 Paso | Sub-estructura | Conectores | Driver | Stub — one row per integration step.
- §4 Cláusula | Descripción | Fuente — one table per connector, 4 fixed rows (Operaciones o mensajes, Formatos de
  datos, Comportamiento ante errores, Límites de tiempo).
- §5 ID | Sub-estructura | Conector | Aspecto | Técnica | Entradas | Resultado esperado — your pre-filled IDs only.
- §6 Sub-estructura | Tests | Pasan | Fallos esperados | Fallan — your numbers; Total row by David Julián.
- §7 Sub-estructura | Conectores | Operaciones de interfaz | Flujos | Sin cubrir y por qué — your row.
- §7 DEF | Tipo | Cambio | Pruebas que lo detectaron | Refuerzo — your DEF row.
- Cells: short phrases, no bullets inside cells. Expected results name the oracle on the other side of the connector:
  "journal: 3 requests, misma Idempotency-Key", "fila en BD de inventory con total_cents = 15000".
- Fuente: contract file and anchor (`orders.yaml:18-20`, `conventions.md:89`, `state-machines.md`).
- Add rows with right-click → Insert row below; delete rows left empty.

## Paragraphs
- Bold lead-in + plain text, as in D1: "Evidencia:", "Aislamiento de datos:", "Análisis:".
- Commands/identifiers may use D1's code color (dark blue #004D80); no code blocks.
- §8 bullets follow D1 exactly: "S2 — TC-S2-04. Partes y conector: orders ↔ PSP (K14). Esperado: 503
  PAYMENT_UNAVAILABLE y 3 intentos (A3). Observado: 2 intentos." No findings → "S<n> — Sin defectos: todos sus
  casos coinciden con el resultado esperado."

## Length and scope
- ≤ 1.5 pages per unit across §4–§8. No introductions, theory or code screenshots.
- Write only subsections tagged with your "[Responsable: …]". Out-of-plan observations: one line in §8.
- Before the PDF (Thu 21:00 review): delete the guide note, all "[Responsable: …]" tags, bracketed placeholders and
  empty rows; insert the table of contents (Insertar → Índice) at its placeholder.
