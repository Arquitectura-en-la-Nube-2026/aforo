# C4 — triage draft (X4) · Sergio

**Estado:** borrador, insumo no bloqueante para `security/triage.md` y `results/results-C4.md` (Julián / Claude
Code). **Entrega:** vie 18 dic 10:00. Regla de triage (`tasks/sergio.md` §5, `thresholds.json` C4.X4): todo
high/critical y todo SAST en gateway/orders se triana individualmente; el resto se agrupa por clase con una
justificación de clase. **"Confirmado" solo con un exploit reproducible**; sin eso, el estado es "pendiente de
exploit", nunca "confirmado".

## Leyenda de estado
- **confirmado (propuesto)** — hay un script o un comando reproducible (citado); falta que alguien con acceso a
  `dev` lo corra para que pase a "confirmado" real. Nunca se usa como "confirmado" final en este borrador.
- **pendiente de exploit** — el hallazgo existe (o se espera que exista por el modelo de ataque) pero no hay un
  exploit reproducible todavía.
- **falso positivo** — con la justificación puntual.
- **confirmado por análisis de configuración; no explotar** — categoría aparte para el hallazgo CI/WIF (guía §4):
  se confirma leyendo Terraform/IAM, nunca ejecutando el ataque.

---

## 1. `quality/p4/security/candidates.md` (Daniel) — entrada pendiente

**Al momento de escribir este borrador, `candidates.md` no existe en el repo** (no está en `quality/p4-daniel` ni
en `quality/p4`; verificado por `git fetch` + `git branch -r`). Según `tasks/daniel.md`, la entrega es jueves 12:00
(primer push 11:00); según `tasks/sergio.md` §5 y §8, si llega tarde (después de jueves 12:00) se triana desde los
reportes crudos del artefacto de CI (`p4-security-scans.yml`: Semgrep, Trivy fs/image, `npm audit`, ZAP baseline).

| id | herramienta | regla/CVE | severidad | archivo:línea o paquete | alcanzable desde ruta pública | estado | justificación / ruta de exploit |
|---|---|---|---|---|---|---|---|
| *(pendiente)* | — | — | — | — | — | pendiente de exploit | tabla a completar cuando exista `candidates.md` o los reportes crudos de CI; no se inventan hallazgos |

**Acción cuando llegue la entrada:** cada fila alta/crítica o SAST de gateway/orders se copia aquí con las 8
columnas completas; el resto se agrupa por clase (ver plantilla de agrupación abajo) con una sola justificación de
clase, p. ej. "dependencia solo de dev" o "no alcanzable desde una ruta pública".

### Plantilla de agrupación para hallazgos de volumen (no individuales)
| grupo | criterio | cuántos (se llena con `candidates.md`) | estado de clase | justificación |
|---|---|---|---|---|
| dependencias dev-only | paquete solo en `devDependencies`, sin camino a producción | — | falso positivo (clase) | no se empaqueta en la imagen de Cloud Run; no hay ruta de ejecución en `dev`/prod |
| hallazgos de infraestructura de prueba (`quality/p3/**`, `quality/p4/**`) | archivo bajo `quality/` | — | falso positivo (clase) | código de arneses de prueba, no del sistema desplegado |
| CVEs de la imagen base no alcanzables desde una ruta expuesta | Trivy image, sin ruta HTTP pública al código afectado | — | pendiente de exploit (clase) | se agrupan y se marcan solo si ningún CVE individual de severidad alta/crítica cae en gateway/orders |

---

## 2. Hallazgos triados individualmente por lectura de código (sin esperar `candidates.md`)

Estos no vienen de un escáner: son los puntos que la guía (`tasks/sergio.md` §2–§4) pide triar aparte, y que ya
se pueden leer en el código hoy. Se listan con el mismo formato para que encajen en `triage.md` cuando se combine.

| id | origen | severidad (criterio) | archivo:línea | alcanzable desde ruta pública | estado | justificación / ruta de exploit |
|---|---|---|---|---|---|---|
| SERGIO-01 | AC5a — conteo de saltos del proxy | media (bypass de cuota, no de autenticación) | `services/gateway/src/trust-proxy.ts:15` | sí, `/api/v1/queue/:eventId/join` | pendiente de exploit | ruta propuesta: `manual-repro-sergio.md` §AC5a; el código confía solo en el último salto, así que el bypass por XFF debería fallar — queda "pendiente" porque nadie lo ha corrido todavía |
| SERGIO-02 | AC5b — ventana fija del limitador | media (permite ráfagas en el borde, D-07 no es el caso aquí) | `services/gateway/src/rate-limit/rate-limit.service.ts:14-18,63-66` | sí, misma ruta | pendiente de exploit | ruta propuesta: `manual-repro-sergio.md` §AC5b; el diseño de ventana fija (no deslizante) es visible en el código, pero el exploit (dos ráfagas de 60 pegadas al borde) no se ha ejecutado |
| SERGIO-03 | AC5c — fail-open del limitador cuando Redis no responde a tiempo | alta (desactiva el control bajo degradación) | `services/gateway/src/rate-limit/rate-limit.service.ts:68-71` | sí, misma ruta, solo bajo FLT-05 | pendiente de exploit (requiere el inyector del job) | el propio comentario de la clase documenta el fail-open ("It FAILS OPEN"); el exploit necesita FLT-05, que solo corre dentro del job de Julián — Sergio no puede confirmarlo por su cuenta |
| SERGIO-04 | AC4c — `X-User-Id` sin verificación dentro de los servicios internos | alta si IAM de borde no bloquea antes | `services/queue/src/queue/user-id.decorator.ts:7-15`; `services/catalog/src/events/events.controller.ts:9-11` | solo si se evade IAM de Cloud Run primero | pendiente de exploit | depende de AC4a/b (control/confirmatorio): si esos ya bloquean en el borde, AC4c nunca llega al código que confía en la cabecera; sin confirmar IAM, no se puede marcar como alcanzable |
| SERGIO-05 | AC6 — firma del webhook sin timestamp/nonce | media (solo explotable si el inbox o la transición tuvieran un hueco) | `services/orders/src/payments/webhook-signature.ts:6-12` | sí, `/api/v1/payments/webhook`, pero requiere capturar un mensaje firmado real primero | pendiente de exploit | el inbox (`webhook.service.ts:33`) ya corta el reenvío idéntico en el primer paso; esto se queda en "pendiente" salvo que el reenvío real (AC6a/b/c) muestre un cambio de estado |

---

## 3. Hallazgo de configuración CI/WIF (guía §4) — confirmado por análisis, no por exploit

| id | descripción | severidad | evidencia | estado | justificación / remediación |
|---|---|---|---|---|---|
| SERGIO-CI-01 | `github-ci` tiene `roles/owner`; el provider de Workload Identity Federation solo condiciona `assertion.repository` (sin rama ni workflow) | crítica (OWASP CICD-SEC-4, Poisoned Pipeline Execution) | `infra/README.md:33-43` (`gcloud projects add-iam-policy-binding $P --role roles/owner --member serviceAccount:github-ci@...`; `--attribute-condition "assertion.repository == '$REPO'"` sin `ref` ni `workflow_ref`) | **confirmado por análisis de configuración; no explotar** (regla §11 de la guía y §2 de `tasks/daniel.md`: "never use or exploit the CI/WIF hole") | cualquier workflow editado en cualquier rama del repo corre como Owner del proyecto. Remediación propuesta (guía §4): cuenta de servicio dedicada de mínimo privilegio para CI, condición del provider sobre `ref` y `workflow_ref`, y limitar el trigger a `workflow_dispatch` |

Este hallazgo va también en `security/finding-ci-wif.md` (producido por Claude Code para Julián); se repite aquí
porque entra en el conteo de X4 ("tool findings triaged... confirmed only with a reproducible exploit" — este caso
es la excepción explícita: confirmado sin exploit, por ser un hallazgo de configuración, no de comportamiento en
ejecución).

---

## 4. Resultados de AC3–AC6 como entradas de X4

La guía (§5) trata el triage de X4 como un solo conjunto que incluye tanto los candidatos de escaneo como el
resultado de los propios abuse cases. Estas filas enlazan a `manual-repro-sergio.md`; su estado real depende de
los runs del jueves 18:30 (`evidence/c4-ac*`), que no existen todavía en este repo.

| AC | criterio de éxito del exploit | estado esperado (guía §2) | estado en este borrador | ruta de detalle |
|---|---|---|---|---|
| AC3 | por construcción (D-07 conocido); medido como impacto (X3), no PASS/FAIL | "successful by construction" | pendiente de evidencia (no es un hallazgo a confirmar/FP, es impacto descriptivo) | `manual-repro-sergio.md` §AC3 |
| AC4a | 2xx de un servicio interno sin token | PASS plausible (control/confirmatorio) | pendiente de evidencia | `manual-repro-sergio.md` §AC4 |
| AC4b | 2xx con ID token de cuenta sin `run.invoker` | PASS plausible (control/confirmatorio) | pendiente de evidencia (falta la cuenta que da Julián) | `manual-repro-sergio.md` §AC4 |
| AC4c | 2xx con `X-User-Id` falsificado tras pasar IAM | "unknown" (guía §2) | pendiente de evidencia | `manual-repro-sergio.md` §AC4 |
| AC5a | >60 joins/60 s desde la misma IP real pese al XFF falso | "unknown" | pendiente de evidencia | `manual-repro-sergio.md` §AC5a |
| AC5b | >60 aceptados en una ventana deslizante de 60 s | "unknown" | pendiente de evidencia | `manual-repro-sergio.md` §AC5b |
| AC5c | >60 aceptados por minuto durante FLT-05 | FAIL conocido por diseño (fail-open documentado), salvo que `EVAL` esté bloqueado en Memorystore (no ejecutado, declarado) | pendiente de evidencia | `manual-repro-sergio.md` §AC5c |
| AC6a/b/c | un cambio de estado causado por el mensaje repetido | "unknown" (sin timestamp/nonce en la firma; el inbox podría bloquearlo, o el patrón de DEF-04 podría reaparecer) | pendiente de evidencia (falta captura Firestore + ejecución real) | `manual-repro-sergio.md` §AC6 |

---

## 5. Lo que falta para cerrar este triage (checklist)

| Falta | De quién / dónde | Cuándo |
|---|---|---|
| `candidates.md` deduplicado | Daniel, `quality/p4-daniel` | jueves 12:00 (o reportes crudos de CI si llega tarde) |
| `evidence/c4-ac3..ac6-*` | job de Julián | jueves 18:30 |
| Confirmación real de SERGIO-01..05 | Julián, en su slot de ejecución | según ventana del jueves |
| `security/finding-ci-wif.md` final | Claude Code para Julián | antes de `results/results-C4.md` |

Ninguna fila de este documento pasa a "confirmado" sin una ejecución real registrada en `evidence/`; este borrador
solo deja listas las rutas de exploit y las justificaciones de clase para que ese paso sea rápido.
