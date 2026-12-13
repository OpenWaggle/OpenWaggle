/**
 * The exports Pi's index re-exports from its terminal UI's modules, as the emitted Pi interactive
 * module's entry reads them. The module's build writes it (`openwaggle:pi-interactive-roots`,
 * scripts/vite/pi-interactive-lazy-module.ts): a function that requires those modules when called,
 * since an import would run them as the file loads, before the main bundle handed over what they
 * import.
 */
declare module 'openwaggle:pi-interactive-roots' {
  export function piInteractiveRoots(): object
}
