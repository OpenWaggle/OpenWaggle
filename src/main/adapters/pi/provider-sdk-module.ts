import { isObjectValue } from '@shared/utils/object-shape'

/**
 * A provider SDK the main build keeps in a lazy module beside the main bundle (`openai`,
 * `@google/genai`, `@anthropic-ai/sdk`, the AWS SDK; scripts/vite/main-lazy-modules.ts): what Pi
 * imports from it, by name. A class Pi
 * constructs is a `class`, an enum whose members it reads is an `enum`, a function it calls is a
 * `function`.
 */
export type ProviderSdkImports = Readonly<Record<string, 'class' | 'enum' | 'function'>>

/** A provider SDK's client class, as Pi constructs it. Its own types are not the app's to import. */
export type ProviderSdkClass = abstract new (...args: never[]) => object

/** A provider SDK's function, as Pi calls it. */
export type ProviderSdkFunction = (...args: never[]) => unknown

/** The emitted file's exports of the names Pi imports. */
export type ProviderSdkModule<Imports extends ProviderSdkImports> = {
  readonly [Name in keyof Imports]: Imports[Name] extends 'class'
    ? ProviderSdkClass
    : Imports[Name] extends 'function'
      ? ProviderSdkFunction
      : object
}

/**
 * Whether an emitted provider SDK file exports each name Pi imports, as what Pi uses it as: a
 * class it can construct, an enum with members to read, a function to call.
 */
export function providerSdkModuleShape<Imports extends ProviderSdkImports>(imports: Imports) {
  return (value: unknown): value is ProviderSdkModule<Imports> =>
    isObjectValue(value) &&
    Object.entries(imports).every(([name, kind]) => {
      const exported: unknown = Reflect.get(value, name)
      return kind === 'enum'
        ? isObjectValue(exported) && Object.keys(exported).length > 0
        : typeof exported === 'function'
    })
}

/**
 * A provider SDK class that loads the SDK only when Pi first uses the class. Pi imports the class
 * as soon as it loads the API module, and pi-coding-agent's compaction imports the OpenAI
 * Responses module up front, so a class read at import would load the SDK for every Session,
 * whatever its provider.
 *
 * Constructing it and reading any property of it load the SDK and answer as the SDK's class does:
 * a static member, `prototype`, and so an `instanceof` against it. Pi only constructs the classes.
 * `in`, a listing of its own keys and `Object.getPrototypeOf` are answered by the stand-in function
 * and load nothing; a Pi release that needs one of them needs its trap here.
 */
export function lazyProviderSdkClass(load: () => ProviderSdkClass) {
  let loaded: ProviderSdkClass | undefined
  const sdkClass = () => {
    loaded ??= load()
    return loaded
  }
  // A plain function, since a proxy must report a class's read-only `prototype` unchanged.
  function ProviderSdkClassStandIn() {
    // Never called: the proxy's `construct` makes the SDK's instance.
  }
  const standIn: typeof ProviderSdkClassStandIn = new Proxy(ProviderSdkClassStandIn, {
    construct: (_target, args, newTarget) => {
      // The SDK's own class when Pi constructs the stand-in, so the instance is the SDK's.
      const instance: unknown = Reflect.construct(
        sdkClass(),
        args,
        newTarget === standIn ? sdkClass() : newTarget,
      )
      // `Reflect.construct` is typed `any` and always returns an object: this only tells the
      // compiler so.
      if (typeof instance !== 'object' || instance === null) {
        throw new TypeError('A provider SDK class constructed no object.')
      }
      return instance
    },
    get: (_target, key) => {
      const member: unknown = Reflect.get(sdkClass(), key)
      return member
    },
  })
  return standIn
}
