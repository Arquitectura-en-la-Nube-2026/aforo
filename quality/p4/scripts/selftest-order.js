// Base self-test (DRY only): 3 iterations of login() + createOrder() against Prism of orders
// (make mock SERVICE=orders). login() must not hit the network with DRY=1.
import { check } from 'k6';
import { buyerEmail, createOrder, ENV, login, measureTags } from '../lib/k6/aforo.js';

export const options = { iterations: 3, vus: 1 };

export function setup() {
  return { token: login(buyerEmail(1, 'pr')) };
}

export default function (data) {
  const res = createOrder(
    data.token,
    { eventId: ENV.EVENT_ID, sectorId: ENV.SECTOR_ID, quantity: 1 },
    undefined,
    measureTags({ pop: 'pr' }),
  );
  check(res, { 'order 201 from the mock': (r) => r.status === 201 });
}
