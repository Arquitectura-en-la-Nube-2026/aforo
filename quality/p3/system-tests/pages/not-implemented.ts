/**
 * Thrown by a Page Object method that is still a stub (owner: Julián, harness owner). Every PO
 * method is implemented today; a member who needs a new one adds the signature with this body and
 * asks Julián to implement it.
 */
export function notImplemented(po: string, method: string): never {
  throw new Error(
    `${po}.${method} not implemented yet — owner: Julián (harness owner); members may add a stub here and ask him`,
  );
}
