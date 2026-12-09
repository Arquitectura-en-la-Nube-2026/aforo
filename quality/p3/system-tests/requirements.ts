// Functional requirements under test (plan-v3 §4.2, faithful English translation). The reporter
// builds the traceability matrix from this registry; tags outside ALLOWED_TAGS fail the run.

export type FeatureId = 'F1' | 'F2' | 'F3' | 'F4' | 'F5';
export type FrId =
  | 'FR-01'
  | 'FR-02'
  | 'FR-03'
  | 'FR-04'
  | 'FR-05'
  | 'FR-06'
  | 'FR-07'
  | 'FR-08'
  | 'FR-09'
  | 'FR-10'
  | 'FR-11'
  | 'FR-12'
  | 'FR-13'
  | 'FR-14'
  | 'FR-15'
  | 'FR-16'
  | 'FR-17'
  | 'FR-18'
  | 'FR-19'
  | 'FR-20'
  | 'FR-21'
  | 'FR-22'
  | 'FR-23'
  | 'FR-24';

export interface Requirement {
  text: string;
  source: string;
  feature: FeatureId;
  /** [A] = assumption: reconstructed, not stated by a source. 'partial' = only part of it is. */
  assumption: 'full' | 'partial' | null;
  /** Which part is the assumption, when partial. */
  assumptionNote?: string;
}

export const FEATURES: Record<FeatureId, string> = {
  F1: 'Waiting room',
  F2: 'Reservation',
  F3: 'Start payment',
  F4: 'Payment outcome',
  F5: 'Expiry',
};

export const REQUIREMENTS: Record<FrId, Requirement> = {
  'FR-01': {
    text: 'Joining an OPEN event returns 201 with position ≥ 1 and estimatedWaitSeconds = ceil(position/batch)·interval',
    source: 'queue.yaml; acceptance step 3',
    feature: 'F1',
    assumption: null,
  },
  'FR-02': {
    text: 'Joining a SCHEDULED or CLOSED event returns 409 SALE_NOT_OPEN; the UI does not offer joining',
    source: 'queue.yaml; apps/web/README.md',
    feature: 'F1',
    assumption: null,
  },
  'FR-03': {
    text: 'Re-joining returns the existing entry: same position (WAITING) or same passToken and passExpiresAt (ADMITTED)',
    source: 'queue.yaml:20,24; services/queue/README.md:63,79',
    feature: 'F1',
    assumption: null,
  },
  'FR-04': {
    text: 'Admission issues a pass with passExpiresAt ≈ now + 600 s; the UI moves to the buy screen with a countdown',
    source: 'queue.yaml; acceptance step 4',
    feature: 'F1',
    assumption: null,
  },
  'FR-05': {
    text: 'When the pass expires the UI returns to the queue, status answers 404 and re-joining issues a new pass',
    source: 'apps/web/README.md rule 3; services/queue/README.md:77-78',
    feature: 'F1',
    assumption: null,
  },
  'FR-06': {
    text: 'A valid sector and quantity returns 201 PENDING_PAYMENT, totalCents = price·quantity, and availability drops by quantity',
    source: 'orders.yaml; acceptance steps 5–6',
    feature: 'F2',
    assumption: null,
  },
  'FR-07': {
    text: 'A quantity < 1, non-integer or out of range returns 422 VALIDATION_ERROR and changes nothing',
    source: 'orders.yaml; conventions.md',
    feature: 'F2',
    assumption: null,
  },
  'FR-08': {
    text: 'Available < quantity returns 409 SOLD_OUT and changes nothing',
    source: 'inventory.yaml; acceptance',
    feature: 'F2',
    assumption: null,
  },
  'FR-09': {
    text: 'Confirmed + quantity > max per person returns 409 LIMIT_EXCEEDED and changes nothing',
    source: 'inventory.yaml; acceptance',
    feature: 'F2',
    assumption: null,
  },
  'FR-10': {
    text: 'Only one ACTIVE reservation per buyer and event: another returns 409 ACTIVE_RESERVATION_EXISTS',
    source: 'conventions.md; state-machines.md',
    feature: 'F2',
    assumption: null,
  },
  'FR-11': {
    text: 'Same Idempotency-Key and body returns the same order with Idempotent-Replayed; a different body returns 409 IDEMPOTENCY_CONFLICT',
    source: 'conventions.md',
    feature: 'F2',
    assumption: null,
  },
  'FR-12': {
    text: 'The UI never offers a quantity the server would reject under FR-08/FR-09',
    source: 'derived',
    feature: 'F2',
    assumption: 'full',
  },
  'FR-13': {
    text: 'Every published event can be reserved',
    source: 'conventions.md:100; catalog.yaml',
    feature: 'F2',
    assumption: null,
  },
  'FR-14': {
    text: 'Paying a PENDING_PAYMENT order leads to a checkout whose amount equals totalCents',
    source: 'orders.yaml; acceptance step 7',
    feature: 'F3',
    assumption: null,
  },
  'FR-15': {
    text: 'With the PSP failing, paying returns 503 PAYMENT_UNAVAILABLE and a generic error with correlationId, and the order stays PENDING_PAYMENT; once the PSP recovers, a new attempt reaches the checkout',
    source: 'D-18; E-06; apps/web/README.md rule 5',
    feature: 'F3',
    assumption: null,
  },
  'FR-16': {
    text: 'After N failures (N = 5; counted as calls) the circuit opens: later attempts return 503 without calling the PSP',
    source: 'D-18',
    feature: 'F3',
    assumption: 'partial',
    assumptionNote: 'failures counted as calls',
  },
  'FR-17': {
    text: 'Paying an order that is not PENDING_PAYMENT returns 409 RESERVATION_EXPIRED; the UI does not offer paying',
    source: 'orders.yaml:94-97; apps/web/README.md',
    feature: 'F3',
    assumption: null,
  },
  'FR-18': {
    text: 'Pay leads to PAID in the order detail and in My orders',
    source: 'acceptance steps 7–9',
    feature: 'F4',
    assumption: null,
  },
  'FR-19': {
    text: 'Decline leaves the order PENDING_PAYMENT; a new attempt creates a new payment and reaches PAID',
    source: 'state-machines.md; apps/web/README.md',
    feature: 'F4',
    assumption: null,
  },
  'FR-20': {
    text: 'Webhook: (a) invalid signature → 401 INVALID_SIGNATURE; (b) duplicate → no change; (c) APPROVED over a DECLINED payment → no change',
    source: 'conventions.md; state-machines.md; acceptance',
    feature: 'F4',
    assumption: 'partial',
    assumptionNote: '(c)',
  },
  'FR-21': {
    text: 'APPROVED after the reservation expired leads to REFUND_PENDING',
    source: 'state-machines.md',
    feature: 'F4',
    assumption: null,
  },
  'FR-22': {
    text: "Reading another buyer's order returns 404",
    source: 'orders.yaml',
    feature: 'F4',
    assumption: null,
  },
  'FR-23': {
    text: 'Without payment before the TTL the order becomes EXPIRED and availability is restored (tolerance 60 s)',
    source: 'acceptance; ADR-0003',
    feature: 'F5',
    assumption: 'partial',
    assumptionNote: 'tolerance',
  },
  'FR-24': {
    text: 'After EXPIRED the same buyer can reserve again',
    source: 'state-machines.md',
    feature: 'F5',
    assumption: null,
  },
};

export const FR_IDS = Object.keys(REQUIREMENTS) as FrId[];
export const FEATURE_TAGS = ['@F1', '@F2', '@F3', '@F4', '@F5', '@SC'] as const;
export const FR_TAGS = FR_IDS.map((id) => `@${id}`);

export const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  ...FEATURE_TAGS,
  ...FR_TAGS,
  '@api',
  '@ui',
  '@psp',
  '@slow',
  '@smoke',
  '@F3-fault',
  '@F3-timeout',
  '@F3-error',
  '@F3-recover',
]);
