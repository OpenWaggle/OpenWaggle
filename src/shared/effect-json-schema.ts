/**
 * JSON Schema for an Effect Schema, written the way Effect 3's `JSONSchema.make` wrote it.
 *
 * OpenWaggle publishes JSON Schemas (the website's config schemas) and advertises them (MCP tool
 * input and output schemas). Effect 4's `toJsonSchemaDocument` describes the same schemas with
 * different keywords: `allOf` wrappers for checks, `const` for literals, other `$defs` names. A
 * client or editor that validated against the old documents would see every one change. This
 * port of Effect 3's generator walks an Effect 4 schema as Effect 3 modelled it:
 *
 * - each check of a node is one refinement around the node, the last check outermost, with that
 *   check's annotations as the refinement's;
 * - a node with an encoding is a transformation from its encoded side, and JSON Schema describes
 *   the encoded side;
 * - a `jsonSchema` annotation, on a node or a check, is Effect 3's JSON Schema annotation: a
 *   fragment with `type`, `anyOf`, `oneOf` or `$ref` replaces the generated one, any other
 *   fragment is merged into it. A check's `toJsonSchema` annotation is read the same way.
 */
import { matchBy } from '@diegogbrisa/ts-match'
import type * as SchemaAST from 'effect/SchemaAST'
import {
  addAnnotations,
  atPathSuffix,
  compactUnion,
  constAny,
  constEmptyStruct,
  constNever,
  constObject,
  constUnknown,
  constVoid,
  enumSchema,
  isNeverWithoutCustomAnnotations,
  jsonAnnotations,
  type JsonSchema,
  literalSchema,
  mergeRefinements,
  type Path,
  unsupported,
} from './effect-json-schema-model'
import {
  encodedSide,
  fullView,
  identifierOf,
  isBuiltInKeyword,
  isOverride,
  jsonSchemaHook,
  pruneUndefined,
  transformationFrom,
  type View,
  viewAnnotations,
  viewJsonAnnotations,
} from './effect-json-schema-view'

export type JsonSchemaTarget = 'jsonSchema7' | 'jsonSchema2020-12'

const META_SCHEMA_URIS = {
  jsonSchema7: 'http://json-schema.org/draft-07/schema#',
  'jsonSchema2020-12': 'https://json-schema.org/draft/2020-12/schema',
} as const satisfies Record<JsonSchemaTarget, string>

const DEFINITION_PATH = '#/$defs/'

interface Options {
  readonly target: JsonSchemaTarget
}

class Generator {
  readonly definitions: Record<string, JsonSchema> = {}

  private readonly options: Options

  constructor(options: Options) {
    this.options = options
  }

  go(view: View, handleIdentifier: boolean, path: Path, handleAnnotation = true): JsonSchema {
    if (handleIdentifier) {
      const id = identifierOf(view)
      if (id !== undefined) {
        const escaped = id.replace(/~/g, '~0').replace(/\//g, '~1')
        const reference = { $ref: `${DEFINITION_PATH}${escaped}` }
        if (!Object.hasOwn(this.definitions, id)) {
          this.definitions[id] = reference
          this.definitions[id] = this.go(view, false, path)
        }
        return reference
      }
    }
    if (handleAnnotation) {
      const hook = jsonSchemaHook(viewAnnotations(view), view.checks > 0)
      if (hook !== undefined) {
        if (isOverride(view, hook)) {
          if (view.checks === 0 && view.ast._tag === 'Declaration') {
            return addAnnotations(hook, viewJsonAnnotations(view))
          }
          return hook
        }
        if (view.checks > 0) {
          const from = transformationFrom(view)
          if (from === undefined) {
            return mergeRefinements(
              this.go({ ast: view.ast, checks: view.checks - 1 }, handleIdentifier, path),
              hook,
              viewJsonAnnotations(view),
            )
          }
          return this.go(fullView(from), handleIdentifier, path)
        }
        return { ...this.go(view, handleIdentifier, path, false), ...hook }
      }
    }
    if (view.checks > 0) {
      return this.go({ ast: view.ast, checks: view.checks - 1 }, handleIdentifier, path)
    }
    const encoded = encodedSide(view.ast)
    if (encoded !== undefined) {
      return addAnnotations(
        this.go(fullView(encoded), handleIdentifier, path),
        viewJsonAnnotations(view),
      )
    }
    return this.node(view, handleIdentifier, path)
  }

  private node(view: View, handleIdentifier: boolean, path: Path): JsonSchema {
    const annotate = (jsonSchema: JsonSchema) =>
      addAnnotations(
        jsonSchema,
        isBuiltInKeyword(view.ast)
          ? jsonAnnotations(view.ast.annotations)
          : viewJsonAnnotations(view),
      )
    return matchBy(view.ast, '_tag')
      .with(
        'Declaration',
        'Undefined',
        'BigInt',
        'UniqueSymbol',
        'Symbol',
        'TemplateLiteral',
        (ast) => {
          throw unsupported(path, ast)
        },
      )
      .with('Suspend', (ast) => {
        if (handleIdentifier) throw unsupported(path, ast)
        return this.go(fullView(ast.thunk()), false, path)
      })
      .with('Never', () => annotate(constNever))
      .with('Void', () => annotate(constVoid))
      .with('Unknown', () => annotate(constUnknown))
      .with('Any', () => annotate(constAny))
      .with('ObjectKeyword', () => annotate(constObject))
      .with('String', () => annotate({ type: 'string' }))
      .with('Number', () => annotate({ type: 'number' }))
      .with('Boolean', () => annotate({ type: 'boolean' }))
      .with('Null', () => annotate({ type: 'null' }))
      .with('Literal', (ast) => annotate(literalSchema(ast, path)))
      .with('Enum', (ast) => annotate(enumSchema(ast)))
      .with('Arrays', (ast) => annotate(this.arrays(ast, path)))
      .with('Objects', (ast) => this.objects(ast, path, annotate))
      .with('Union', (ast) => {
        const anyOf = compactUnion(ast.types.map((type) => this.go(fullView(type), true, path)))
        if (anyOf.length === 0) return constNever
        const [only] = anyOf
        if (anyOf.length === 1 && only !== undefined) return annotate(only)
        return annotate({ anyOf })
      })
      .exhaustive()
  }

  private member(ast: SchemaAST.AST, path: Path) {
    return addAnnotations(
      this.go(fullView(ast), true, path),
      jsonAnnotations(ast.context?.annotations),
    )
  }

  private arrays(ast: SchemaAST.Arrays, path: Path) {
    const elements = ast.elements.map((element, index) => this.member(element, [...path, index]))
    const rest = ast.rest.map((type) => this.member(type, path))
    const output: JsonSchema = { type: 'array' }
    const draft07 = this.options.target === 'jsonSchema7'
    if (elements.length > 0) {
      output.minItems =
        elements.length -
        ast.elements.filter((element) => element.context?.isOptional === true).length
      output[draft07 ? 'items' : 'prefixItems'] = elements
    }
    const [head] = rest
    if (head === undefined) {
      if (elements.length > 0) output[draft07 ? 'additionalItems' : 'items'] = false
      else output.maxItems = 0
      return output
    }
    const firstRest = ast.rest[0]
    const homogeneous = rest.length === 1 && ast.elements.every((element) => element === firstRest)
    if (homogeneous) {
      output.items = head
      if (!draft07) delete output.prefixItems
    } else {
      output[draft07 ? 'additionalItems' : 'items'] = head
    }
    if (rest.length > 1) {
      throw new Error(
        `Generating a JSON Schema for post-rest elements is not supported${atPathSuffix(path)}`,
      )
    }
    return output
  }

  private objects(
    ast: SchemaAST.Objects,
    path: Path,
    annotate: (jsonSchema: JsonSchema) => JsonSchema,
  ) {
    if (ast.propertySignatures.length === 0 && ast.indexSignatures.length === 0) {
      return annotate(constEmptyStruct)
    }
    const required: string[] = []
    const properties: Record<string, JsonSchema> = {}
    const output: JsonSchema = { type: 'object', required, properties, additionalProperties: false }
    const patterns = this.indexSignatures(ast, path, output)
    for (const signature of ast.propertySignatures) {
      this.property(signature, path, properties, required)
    }
    if (patterns.patternProperties !== undefined) {
      delete output.additionalProperties
      output.patternProperties = { '': patterns.patternProperties }
    }
    if (patterns.propertyNames !== undefined) output.propertyNames = patterns.propertyNames
    return annotate(output)
  }

  /**
   * Effect 3's index signatures: a plain string key sets `additionalProperties` on `output`, a
   * refined string or template literal key becomes the returned pattern schemas.
   */
  private indexSignatures(ast: SchemaAST.Objects, path: Path, output: JsonSchema) {
    let patternProperties: JsonSchema | undefined
    let propertyNames: JsonSchema | undefined
    for (const signature of ast.indexSignatures) {
      const type = pruneUndefined(signature.type) ?? signature.type
      const parameter = signature.parameter
      if (parameter._tag === 'String' && parameter.checks === undefined) {
        const additional = this.go(fullView(type), true, path)
        output.additionalProperties = isNeverWithoutCustomAnnotations(additional)
          ? false
          : additional
        continue
      }
      if (parameter._tag !== 'String' && parameter._tag !== 'TemplateLiteral') {
        throw unsupported(path, parameter)
      }
      patternProperties = this.go(fullView(type), true, path)
      propertyNames = this.go(fullView(parameter), true, path)
    }
    return { patternProperties, propertyNames }
  }

  private property(
    signature: SchemaAST.PropertySignature,
    path: Path,
    properties: Record<string, JsonSchema>,
    required: string[],
  ) {
    const name = signature.name
    if (typeof name !== 'string') {
      throw new Error(`Unsupported key\nDetails: Cannot encode ${String(name)} key to JSON Schema`)
    }
    const pruned = pruneUndefined(signature.type)
    const type = pruned ?? signature.type
    properties[name] = addAnnotations(
      this.go(fullView(type), true, [...path, name]),
      jsonAnnotations(signature.type.context?.annotations),
    )
    if (signature.type.context?.isOptional !== true && pruned === undefined) required.push(name)
  }
}

/** Effect 3's `JSONSchema.make(schema, { target })`. */
export function makeJsonSchema(
  schema: { readonly ast: SchemaAST.AST },
  target: JsonSchemaTarget = 'jsonSchema7',
) {
  const generator = new Generator({ target })
  const jsonSchema = generator.go(fullView(schema.ast), true, [])
  const out: JsonSchema = { $schema: META_SCHEMA_URIS[target], $defs: {}, ...jsonSchema }
  if (Object.keys(generator.definitions).length === 0) delete out.$defs
  else out.$defs = generator.definitions
  // A copy has an object literal's type, which the MCP SDK's string-keyed JSON Schema type accepts;
  // the `JsonSchema` interface itself has no index signature.
  return { ...out }
}
