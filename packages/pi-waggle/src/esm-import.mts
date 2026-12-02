/**
 * A real `import()`, which a CommonJS module can use to load an ES module. TypeScript compiles a
 * literal `import()` to `require()` in pi-waggle's CommonJS build, and `require()` cannot load a
 * package whose exports have only an `import` condition, such as pi-ai. An `.mts` file is an ES
 * module in both builds, so this `import()` is never compiled away, and it resolves from this file
 * as a literal one would. The CommonJS build loads this file with `require()`, which Node loads as
 * an ES module (`require(esm)`, Node 22.12 and later; pi-waggle needs 22.19).
 */
export function importEsm(specifier: string) {
  const loaded: Promise<unknown> = import(specifier)
  return loaded
}
