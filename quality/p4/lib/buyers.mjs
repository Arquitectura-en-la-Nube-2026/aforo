// Buyer identity helpers: the gateway's simulated login (D-06) derives the user id as the UUID v5
// of the lower-cased email in AFORO_USER_NAMESPACE (services/gateway/src/auth/login.service.ts).
// Used by the oracle to map ACTIVE reservations (buyer_id) to a script population.
import { createHash } from 'node:crypto';

export const AFORO_USER_NAMESPACE = 'd394b39c-c447-5a1f-b3ab-44c4b07be48c';

export function uuidv5(name, namespace = AFORO_USER_NAMESPACE) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const h = createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const buyerIdFromEmail = (email) => uuidv5(String(email).toLowerCase());
