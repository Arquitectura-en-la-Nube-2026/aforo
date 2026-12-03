'use strict';
// Helpers for the hand-written K13 contract (orders-inventory.contract.json, DECISIONS #22):
// fill placeholders, check an interaction against contracts/openapi/inventory.yaml (ajv), match a real
// response by type + rules (provider side) and turn an interaction into a WireMock stub (consumer side).
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats').default;
const { ROOT } = require('../harness/index.cjs');

const contract = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'orders-inventory.contract.json'), 'utf8'),
);

// ---- placeholders ---------------------------------------------------------------------------------
function fill(value, vars) {
  if (typeof value === 'string') {
    const whole = value.match(/^\{\{(\w+)\}\}$/);
    if (whole) {
      if (!(whole[1] in vars)) throw new Error(`contract: no value for {{${whole[1]}}}`);
      return vars[whole[1]];
    }
    return value.replace(/\{\{(\w+)\}\}/g, (_, name) => {
      if (!(name in vars)) throw new Error(`contract: no value for {{${name}}}`);
      return String(vars[name]);
    });
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vars));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars)]));
  }
  return value;
}

// ---- published interface (inventory.yaml + common.yaml) --------------------------------------------
const BASE = 'https://aforo.test/contracts/openapi/';
const DOCS = {
  [`${BASE}inventory.yaml`]: 'contracts/openapi/inventory.yaml',
  [`${BASE}components/common.yaml`]: 'contracts/openapi/components/common.yaml',
};
// Where each response schema named in the contract lives.
const SCHEMA_HOME = {
  Reservation: `${BASE}inventory.yaml`,
  Problem: `${BASE}components/common.yaml`,
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const docs = {};
for (const [id, file] of Object.entries(DOCS)) {
  docs[id] = YAML.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  ajv.addSchema({ ...docs[id], $id: id });
}

function absoluteRefs(node, base) {
  if (Array.isArray(node)) return node.map((n) => absoluteRefs(n, base));
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        k === '$ref' && typeof v === 'string' ? new URL(v, base).href : absoluteRefs(v, base),
      ]),
    );
  }
  return node;
}

const subsetValidators = {};
/**
 * The contract is minimal, so it is checked as a subset of the published schema: every field it names
 * must exist in the schema (additionalProperties: false) and hold a valid value; `required` is dropped
 * because the contract may omit fields orders does not read.
 */
function subsetValidator(name) {
  if (!subsetValidators[name]) {
    const home = SCHEMA_HOME[name];
    if (!home) throw new Error(`contract: unknown schema ${name}`);
    const schema = docs[home].components.schemas[name];
    subsetValidators[name] = ajv.compile({
      type: 'object',
      additionalProperties: false,
      properties: absoluteRefs(schema.properties, home),
    });
  }
  return subsetValidators[name];
}

/** Errors (strings) of the interaction's response example against inventory.yaml; [] if it conforms. */
function checkAgainstPublished(interaction) {
  const { response } = interaction;
  const validate = subsetValidator(response.schema);
  const errors = [];
  if (!validate(response.body)) {
    errors.push(
      ...validate.errors.map(
        (e) => `${response.schema}${e.instancePath} ${e.message} ${JSON.stringify(e.params)}`,
      ),
    );
  }
  const op =
    docs[`${BASE}inventory.yaml`].paths[interaction.request.path]?.[
      interaction.request.method.toLowerCase()
    ];
  if (!op)
    errors.push(
      `${interaction.request.method} ${interaction.request.path} is not in inventory.yaml`,
    );
  else if (!op.responses[String(response.status)])
    errors.push(`status ${response.status} is not declared for ${op.operationId}`);
  if (response.schema === 'Problem' && response.status !== 404) {
    const described = op?.responses[String(response.status)]?.description ?? '';
    if (!described.includes(response.body.code))
      errors.push(`code ${response.body.code} is not listed for ${response.status}`);
  }
  return errors;
}

// ---- matching (provider side) ---------------------------------------------------------------------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const RULES = {
  equals: (actual, expected) => actual === expected,
  uuid: (actual) => typeof actual === 'string' && UUID.test(actual),
  'utc-timestamp': (actual) =>
    typeof actual === 'string' && UTC.test(actual) && !Number.isNaN(Date.parse(actual)),
  'media-type': (actual, expected) =>
    typeof actual === 'string' && actual.split(';')[0].trim().toLowerCase() === expected,
  type: (actual, expected) =>
    actual !== undefined && actual !== null && typeof actual === typeof expected,
};

/**
 * Compares a real response { status, headers (Headers), body } with the interaction. Every field named in
 * the expected body must be present and satisfy its rule (default: same JSON type); extra fields are
 * allowed. Returns the list of mismatches.
 */
function match(interaction, actual) {
  const expected = interaction.response;
  const rules = expected.rules ?? {};
  const problems = [];
  if (actual.status !== expected.status)
    problems.push(`status ${actual.status}, contract ${expected.status}`);
  for (const [name, value] of Object.entries(expected.headers ?? {})) {
    const rule = rules[`header.${name}`] ?? 'equals';
    const got = actual.headers.get(name);
    if (!RULES[rule](got, value))
      problems.push(`header ${name}: ${JSON.stringify(got)} breaks ${rule} (${value})`);
  }
  const body = actual.body ?? {};
  for (const [field, value] of Object.entries(expected.body ?? {})) {
    const rule = rules[`body.${field}`] ?? 'type';
    if (!(field in body)) problems.push(`body.${field} missing`);
    else if (!RULES[rule](body[field], value))
      problems.push(
        `body.${field}: ${JSON.stringify(body[field])} breaks ${rule} (${JSON.stringify(value)})`,
      );
  }
  return problems;
}

// ---- stub (consumer side) -------------------------------------------------------------------------
/** WireMock mapping served from the interaction: the request must match it exactly, the response is the example. */
function toStub(interaction, vars) {
  const request = fill(interaction.request, vars);
  return {
    request: {
      method: request.method,
      urlPath: request.path,
      headers: Object.fromEntries(
        Object.entries(request.headers).map(([k, v]) => [k, { equalTo: v }]),
      ),
      bodyPatterns: [{ equalToJson: request.body, ignoreExtraElements: false }],
    },
    response: {
      status: interaction.response.status,
      headers: interaction.response.headers,
      jsonBody: interaction.response.body,
    },
  };
}

const byId = Object.fromEntries(contract.interactions.map((i) => [i.id, i]));

module.exports = {
  contract,
  interactions: contract.interactions,
  byId,
  fill,
  checkAgainstPublished,
  match,
  toStub,
};
