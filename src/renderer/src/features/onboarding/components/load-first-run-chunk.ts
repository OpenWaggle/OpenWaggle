/**
 * The one dynamic import of the first-run chunk. Each `import()` call site carries its own preload
 * list, so the dialog gate and the app root's watcher share this one.
 */
export function loadFirstRunChunk() {
  return import('./first-run-chunk')
}
