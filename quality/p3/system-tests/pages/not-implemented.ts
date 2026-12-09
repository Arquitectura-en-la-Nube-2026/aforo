/** Thrown by Page Object methods that are still stubs (owner: Juan Esteban). */
export function notImplemented(po: string, method: string): never {
  throw new Error(
    `${po}.${method} not implemented yet — owner: Juan Esteban; members may add a method here and tell him`,
  );
}
