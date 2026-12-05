/**
 * What built ES modules use of one package, read from oxc's module record and syntax tree: each
 * name they import from it and each member they read of a namespace import of it. The main bundle
 * resolves `undici`, which Pi imports as a namespace, to a stand-in that exports only the members
 * Pi reads (src/main/adapters/pi/undici/pi-undici.ts). A named import the stand-in lacks fails the
 * main build, but Rolldown leaves a missing member of a namespace undefined, which fails only the
 * Run that reads it. So any other use of the namespace (passed on, read with a computed key), a
 * re-export of all, a dynamic import or a subpath is listed apart, for a test to refuse.
 */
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

/** Adds what one module imports and re-exports from the package; returns its namespace bindings. */
function addImports(file: string, record: ModuleRecord, packageName: string, uses: Uses) {
  const namespaces = new Set<string>()
  for (const { moduleRequest, entries } of record.staticImports) {
    if (!isPackageRequest(moduleRequest.value, packageName)) continue
    if (moduleRequest.value !== packageName) {
      uses.unlisted.push(`${file}: import of ${moduleRequest.value}`)
      continue
    }
    for (const { importName, localName } of entries) {
      if (importName.kind === 'NamespaceObject') namespaces.add(localName.value)
      else uses.names.add(importName.name ?? 'default')
    }
  }
  for (const statement of record.staticExports) {
    for (const { moduleRequest, importName } of statement.entries) {
      if (moduleRequest === null || !isPackageRequest(moduleRequest.value, packageName)) continue
      if (importName.kind === 'Name' && moduleRequest.value === packageName) {
        uses.names.add(importName.name ?? 'default')
      } else uses.unlisted.push(`${file}: export * from ${moduleRequest.value}`)
    }
  }
  return namespaces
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

/** The members a program reads of its `namespaces`; false for one it uses another way. */
function namespaceMembers(program: object, namespaces: ReadonlySet<string>) {
  const members: (string | false)[] = []
  walk(program, null, (node, parent) => {
    const name = field(node, 'name')
    if (field(node, 'type') !== 'Identifier' || typeof name !== 'string') return
    if (!namespaces.has(name) || isNameInDeclaration(node, parent)) return
    members.push(memberRead(node, parent) ?? false)
  })
  return members
}

/** The names `modules` import from `packageName` or read of a namespace import of it, sorted. */
export function packageMembersRead(modules: readonly BuiltModule[], packageName: string) {
  const uses: Uses = { names: new Set<string>(), unlisted: [] }
  for (const module of modules) {
    const { program, module: record } = parseSync(module.file, module.source, {
      sourceType: 'module',
    })
    const namespaces = addImports(module.file, record, packageName, uses)
    addDynamicImports(module, record, packageName, uses)
    const members = namespaceMembers(program, namespaces)
    for (const member of members) if (member !== false) uses.names.add(member)
    if (members.includes(false)) {
      uses.unlisted.push(
        `${module.file}: the ${packageName} namespace used other than by reading a named member`,
      )
    }
  }
  return { names: [...uses.names].toSorted(), unlisted: uses.unlisted }
}
