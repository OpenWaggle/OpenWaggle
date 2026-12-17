/**
 * Finding and loading installed packages and files the build emits (ADR 0089). No Effect service
 * resolves a package the way Node's loader does, so this module is the one place main code reads
 * `node:module`.
 */
import nodeModule, { createRequire } from 'node:module'

/** The file `specifier` resolves to for code in `fromFile`. */
export function resolvePackage(specifier: string, fromFile: string) {
  return createRequire(fromFile).resolve(specifier)
}

/** Loads a CommonJS file by path, as code in `fromFile` would. */
export function loadCommonJsFile(file: string, fromFile: string) {
  const loaded: unknown = createRequire(fromFile)(file)
  return loaded
}

/** Writes V8's compile cache for what this process compiled so far (src/main/boot.ts). */
export function flushCompileCache() {
  nodeModule.flushCompileCache()
}
