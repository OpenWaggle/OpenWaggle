/**
 * Effect 4 schema nodes as Effect 3's JSON Schema generator saw them: refinements, transformations
 * and the annotations that name, describe or replace a node's JSON Schema.
 */
import { EXCESS_PROPERTIES_REFUSED_ANNOTATION } from '@openwaggle/extension-sdk/internal/schema-fields'
import * as SchemaAST from 'effect/SchemaAST'
import {
  type Annotations,
  isJsonSchema,
  jsonAnnotations,
  type JsonSchema,
  stringAnnotation,
} from './effect-json-schema-model'

/** A check's `toJsonSchema` annotation, called the way this generator calls it. */
type JsonSchemaCompiler = (context: {
  readonly type: undefined
  readonly schemas: readonly never[]
}) => unknown

/**
 * The title and description Effect 3 gave its keyword schemas. Its generator published them,
 * except a string's, number's or boolean's, which it recognized as built in.
 */
const KEYWORD_ANNOTATIONS: Partial<
  Record<SchemaAST.AST['_tag'], Readonly<Record<string, string>>>
> = {
  Undefined: { title: 'undefined' },
  Void: { title: 'void' },
  Never: { title: 'never' },
  Unknown: { title: 'unknown' },
  Any: { title: 'any' },
  ObjectKeyword: {
    title: 'object',
    description: 'an object in the TypeScript meaning, i.e. the `object` type',
  },
}

/**
 * One node as Effect 3 saw it: `ast` with its first `checks` checks applied. A node whose checks
 * are all applied and that has an encoding is a transformation; with none applied and no
 * encoding it is the bare node.
 */
export interface View {
  readonly ast: SchemaAST.AST
  readonly checks: number
}

function checksOf(ast: SchemaAST.AST) {
  return ast.checks ?? []
}

/**
 * The schema `withExcessPropertiesRefused` guards, for a node decoded through its guard: JSON
 * Schema describes the guarded schema, as it described Effect 3's annotated one.
 */
function guardedSchema(ast: SchemaAST.AST) {
  const encoded = ast.encoding?.[ast.encoding.length - 1]?.to
  if (encoded === undefined) return undefined
  for (const check of checksOf(encoded)) {
    const guarded = check.annotations?.[EXCESS_PROPERTIES_REFUSED_ANNOTATION]
    if (SchemaAST.isAST(guarded)) return guarded
  }
  return undefined
}

export function fullView(ast: SchemaAST.AST) {
  const target = guardedSchema(ast) ?? ast
  const view: View = { ast: target, checks: checksOf(target).length }
  return view
}

export function encodedSide(ast: SchemaAST.AST) {
  const links = ast.encoding
  return links === undefined ? undefined : links[links.length - 1]?.to
}

/** The annotations of what the view is: its outermost check's, or the node's own. */
export function viewAnnotations(view: View) {
  const annotations: Annotations =
    view.checks === 0 ? view.ast.annotations : checksOf(view.ast)[view.checks - 1]?.annotations
  return annotations
}

function isJsonSchemaCompiler(value: unknown): value is JsonSchemaCompiler {
  return typeof value === 'function'
}

export function jsonSchemaHook(annotations: Annotations, isCheck: boolean) {
  const fragment = annotations?.jsonSchema
  if (isJsonSchema(fragment)) return fragment
  if (!isCheck) return undefined
  const compile = annotations?.toJsonSchema
  if (!isJsonSchemaCompiler(compile)) return undefined
  const compiled = compile({ type: undefined, schemas: [] })
  return isJsonSchema(compiled) ? compiled : undefined
}

export function identifierOf(view: View): string | undefined {
  const annotations = viewAnnotations(view)
  const identifier =
    stringAnnotation(annotations, 'jsonIdentifier') ?? stringAnnotation(annotations, 'identifier')
  if (identifier !== undefined) return identifier
  if (view.checks === 0 && view.ast._tag === 'Suspend') {
    return identifierOf(fullView(view.ast.thunk()))
  }
  return undefined
}

export function isBuiltInKeyword(ast: SchemaAST.AST) {
  return ast._tag === 'String' || ast._tag === 'Number' || ast._tag === 'Boolean'
}

export function viewJsonAnnotations(view: View) {
  if (view.checks > 0) return jsonAnnotations(viewAnnotations(view))
  const keyword = KEYWORD_ANNOTATIONS[view.ast._tag]
  const own = view.ast.annotations
  if (keyword !== undefined) return jsonAnnotations({ ...keyword, ...own })
  return jsonAnnotations(own)
}

export function isOverride(view: View, hook: JsonSchema) {
  if (view.checks > 0 && stringAnnotation(viewAnnotations(view), 'title') === 'int') {
    return 'type' in hook && hook.type !== 'integer'
  }
  return 'type' in hook || 'oneOf' in hook || 'anyOf' in hook || '$ref' in hook
}

/** Effect 3's `getTransformationFrom`: the encoded side under a view's refinements, if any. */
export function transformationFrom(view: View): SchemaAST.AST | undefined {
  const encoded = encodedSide(view.ast)
  if (encoded !== undefined) return encoded
  if (view.ast._tag === 'Suspend' && view.checks === 0) {
    return transformationFrom(fullView(view.ast.thunk()))
  }
  return undefined
}

/** A union without its `undefined` members, or `undefined` when it has none to drop. */
export function pruneUndefined(ast: SchemaAST.AST) {
  if (jsonSchemaHook(ast.annotations, false) !== undefined) return undefined
  if (ast._tag !== 'Union' || ast.checks !== undefined || ast.encoding !== undefined) {
    return undefined
  }
  const kept = ast.types.filter((type) => type._tag !== 'Undefined')
  if (kept.length === ast.types.length) return undefined
  const [only] = kept
  if (kept.length === 1 && only !== undefined) return only
  return new SchemaAST.Union(kept, ast.options)
}
