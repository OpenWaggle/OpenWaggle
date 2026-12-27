/**
 * What built ES modules use of one package, read from oxc's module record and syntax tree: each
 * name they import from it and each member they read of a namespace import of it. The main bundle
 * resolves `undici`, which Pi imports as a namespace, to a stand-in that exports only the members
 * Pi reads (src/main/adapters/pi/undici/pi-undici.ts). A named import the stand-in lacks fails the
 * main build, but Rolldown leaves a missing member of a namespace undefined, which fails only the
 * Run that reads it. So any other use of the namespace (passed on, read with a computed key), a
 * re-export of all, a dynamic import, a subpath, an import for its side effects and a call that is
 * passed the package's name, as `require` and `createRequire(...)` are, is listed apart, for a test
 * to refuse. An `import()` or a call whose argument is not a string literal names no package this
 * can read, so it is not listed.
 */
import path from 'node:path'
import { isObjectValue } from '@shared/utils/object-shape'
import { parseSync } from 'vite'
import type { BuiltModule } from './provider-sdk-imports'

type Visit = (node: object, parent: object | null) => void

function isSyntaxNode(value: unknown): value is object {
  return isObjectValue(value) && typeof Reflect.get(value, 'type') === 'string'
}

function walk(node: object, parent: object | null, visit: Visit) {
  visit(node, parent)
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isSyntaxNode(child)) walk(child, node, visit)
    }
  }
}

function field(node: object | null, name: string) {
  const value: unknown = node === null ? undefined : Reflect.get(node, name)
  return value
}

/** Whether `node` names a key or a declaration in `parent`, not a reference to a binding. */
function isNameInDeclaration(node: object, parent: object | null) {
  const kind = field(parent, 'type')
  if (field(parent, 'computed') === true) return false
  if (kind === 'MemberExpression') return field(parent, 'property') === node
  if (kind === 'Property' || kind === 'MethodDefinition' || kind === 'PropertyDefinition') {
    return field(parent, 'key') === node
  }
  return kind === 'ImportNamespaceSpecifier'
}

/** The member a reference to a namespace binding reads, or null when it is used another way. */
function memberRead(node: object, parent: object | null) {
  if (field(parent, 'type') !== 'MemberExpression' || field(parent, 'object') !== node) return null
  const property = field(parent, 'property')
  if (field(parent, 'computed') === true || !isObjectValue(property)) return null
  const name = field(property, 'name')
  return typeof name === 'string' ? name : null
}

function isPackageRequest(request: string, packageName: string) {
  return request === packageName || request.startsWith(`${packageName}/`)
}

type ModuleRecord = ReturnType<typeof parseSync>['module']

interface Uses {
  readonly names: Set<string>
  readonly unlisted: string[]
}

/**
 * Adds what one module imports from the package; returns its namespace bindings, and the bindings
 * of names in `namespaceExports` (a namespace the package exports by name) with that name.
 */
function addImports(
  file: string,
  record: ModuleRecord,
  packageName: string,
  uses: Uses,
  namespaceExports: readonly string[],
) {
  const namespaces = new Set<string>()
  const exported = new Map<string, string>()
  for (const { moduleRequest, entries } of record.staticImports) {
    if (!isPackageRequest(moduleRequest.value, packageName)) continue
    if (moduleRequest.value !== packageName) {
      uses.unlisted.push(`${file}: import of ${moduleRequest.value}`)
      continue
    }
    if (entries.length === 0) {
      uses.unlisted.push(`${file}: import of ${packageName} for its side effects`)
    }
    for (const { importName, localName, isType } of entries) {
      // A type is erased: TypeScript source imports one without using the package.
      if (isType) continue
      const name = importName.name ?? 'default'
      if (importName.kind === 'NamespaceObject') {
        namespaces.add(localName.value)
        continue
      }
      if (namespaceExports.includes(name)) exported.set(localName.value, name)
      else uses.names.add(name)
    }
  }
  return { namespaces, exported }
}

/** Adds what one module re-exports from the package. */
function addReExports(file: string, record: ModuleRecord, packageName: string, uses: Uses) {
  for (const statement of record.staticExports) {
    for (const { moduleRequest, importName, isType } of statement.entries) {
      if (isType) continue
      if (moduleRequest === null || !isPackageRequest(moduleRequest.value, packageName)) continue
      if (importName.kind === 'Name' && moduleRequest.value === packageName) {
        uses.names.add(importName.name ?? 'default')
      } else uses.unlisted.push(`${file}: export * from ${moduleRequest.value}`)
    }
  }
}

function addDynamicImports(
  module: BuiltModule,
  record: ModuleRecord,
  packageName: string,
  uses: Uses,
) {
  for (const { moduleRequest } of record.dynamicImports) {
    const request = module.source
      .slice(moduleRequest.start, moduleRequest.end)
      .replace(/^["'`]|["'`]$/gu, '')
    if (isPackageRequest(request, packageName)) {
      uses.unlisted.push(`${module.file}: import() of ${request}`)
    }
  }
}

/** The package requests a program passes to a call as a string, as `require("undici")` does. */
function requestsPassedToCalls(program: object, packageName: string) {
  const requests: string[] = []
  walk(program, null, (node) => {
    const kind = field(node, 'type')
    if (kind !== 'CallExpression' && kind !== 'NewExpression') return
    const callArguments: unknown = field(node, 'arguments')
    const first: unknown = Array.isArray(callArguments) ? callArguments[0] : undefined
    const request =
      isSyntaxNode(first) && field(first, 'type') === 'Literal' ? field(first, 'value') : null
    if (typeof request === 'string' && isPackageRequest(request, packageName)) {
      requests.push(request)
    }
  })
  return requests
}

const NO_RUNTIME_READ = new Set(['ImportSpecifier', 'TSQualifiedName', 'TSTypeQuery'])

/** The members a program reads of its `namespaces`; false for one it uses another way. */
function namespaceMembers(program: object, namespaces: ReadonlySet<string>) {
  const members: (string | false)[] = []
  walk(program, null, (node, parent) => {
    const name = field(node, 'name')
    if (field(node, 'type') !== 'Identifier' || typeof name !== 'string') return
    if (!namespaces.has(name) || isNameInDeclaration(node, parent)) return
    // The import that binds a name exported as a namespace, and its uses in TypeScript types
    // (`Schema.Type<…>`), which are erased, read nothing at run time.
    if (NO_RUNTIME_READ.has(String(field(parent, 'type')))) return
    members.push(memberRead(node, parent) ?? false)
  })
  return members
}

/**
 * The names `modules` import from `packageName` or read of a namespace import of it, sorted. A name
 * in `namespaceExports` is a namespace the package exports (`Schema` from `@shared/schema`): each
 * member read of it is listed as `Schema.Struct` instead of the name itself.
 */
export function packageMembersRead(
  modules: readonly BuiltModule[],
  packageName: string,
  namespaceExports: readonly string[] = [],
) {
  const uses: Uses = { names: new Set<string>(), unlisted: [] }
  for (const module of modules) {
    const { program, module: record } = parseSync(module.file, module.source, {
      sourceType: 'module',
    })
    const { namespaces, exported } = addImports(
      module.file,
      record,
      packageName,
      uses,
      namespaceExports,
    )
    addReExports(module.file, record, packageName, uses)
    addDynamicImports(module, record, packageName, uses)
    for (const request of requestsPassedToCalls(program, packageName)) {
      uses.unlisted.push(`${module.file}: a call passed ${JSON.stringify(request)}`)
    }
    const members = namespaceMembers(program, namespaces)
    for (const member of members) if (member !== false) uses.names.add(member)
    if (members.includes(false)) {
      uses.unlisted.push(
        `${module.file}: the ${packageName} namespace used other than by reading a named member`,
      )
    }
    for (const [local, name] of exported) {
      const read = namespaceMembers(program, new Set([local]))
      for (const member of read) if (member !== false) uses.names.add(`${name}.${member}`)
      if (read.includes(false)) {
        uses.unlisted.push(
          `${module.file}: ${name} of ${packageName} used other than by reading a member`,
        )
      }
    }
  }
  return { names: [...uses.names].toSorted(), unlisted: uses.unlisted }
}

const SOURCE_SPECIFIERS = /from\s+['"]([^'"]+)['"]/gu

/** The checkout path an import specifier of `file` names, for `@shared/` and relative ones. */
function specifierPath(file: string, specifier: string) {
  if (specifier.startsWith('@shared/')) return `src/shared/${specifier.slice('@shared/'.length)}.ts`
  if (!specifier.startsWith('.')) return null
  return `${path.posix.join(path.posix.dirname(file), specifier)}.ts`
}

/**
 * The members built modules read of the source module `peer` (a checkout path), however each
 * imports it, and each use that reads no named member (`unlisted`): a destructure or a bare use of
 * a namespace import, `export *`, an `import()`. A lazy module hands each source peer exactly the
 * names: a whole namespace would keep every export of the file in the main bundle, and an unlisted
 * use would read a member the module was not handed, `undefined` when it runs.
 */
export function sourcePeerMembersRead(modules: readonly BuiltModule[], peer: string) {
  const names = new Set<string>()
  const unlisted: string[] = []
  for (const module of modules) {
    for (const [, specifier] of module.source.matchAll(SOURCE_SPECIFIERS)) {
      if (specifier === undefined || specifierPath(module.file, specifier) !== peer) continue
      const read = packageMembersRead([module], specifier, [])
      for (const name of read.names) names.add(name)
      unlisted.push(...read.unlisted)
    }
  }
  return { names: [...names].toSorted(), unlisted }
}
