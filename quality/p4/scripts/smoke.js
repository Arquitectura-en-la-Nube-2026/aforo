// P4 environment smoke: 5 it/s x 30 s GET /health/live on the gateway (no entry in thresholds.json;
// its verdict line is REPORT). Open model: maxVUs >= total arrivals (150).
import { get, measureTags } from '../lib/k6/aforo.js';

export const options = {
  scenarios: {
    measure: {
      executor: 'constant-arrival-rate',
      rate: 5,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 10,
      maxVUs: 150,
    },
  },
};

export default function () {
  get('/health/live', null, measureTags(), 'GET /health/live');
}
