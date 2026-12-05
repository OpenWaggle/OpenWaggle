import { isObjectValue } from '@shared/utils/object-shape'

/**
 * A provider SDK the main build keeps in a lazy module beside the main bundle (`openai`,
 * `@google/genai`; scripts/vite/main-lazy-modules.ts): what Pi imports from it, by name. A class Pi
 * constructs is a `class`, an enum whose members it reads is an `enum`.
 */
export type ProviderSdkImports = Readonly<Record<string, 'class' | 'enum'>>

/** A provider SDK's client class, as Pi constructs it. Its own types are not the app's to import. */
export type ProviderSdkClass = abstract new (...args: never[]) => object

/** The emitted file's exports of the names Pi imports. */
export type ProviderSdkModule<Imports extends ProviderSdkImports> = {
  readonly [Name in keyof Imports]: Imports[Name] extends 'class' ? ProviderSdkClass : object
}

/** Whether an emitted provider SDK file exports each name Pi imports, as what Pi uses it as. */
export function providerSdkModuleShape<Imports extends ProviderSdkImports>(imports: Imports) {
  return (value: unknown): value is ProviderSdkModule<Imports> =>
    isObjectValue(value) &&
    Object.entries(imports).every(([name, kind]) => {
      const exported: unknown = Reflect.get(value, name)
      return kind === 'class' ? typeof exported === 'function' : isObjectValue(exported)
    })
}

/**
 * A provider SDK class that loads the SDK only when Pi first uses the class: constructs it, reads
 * one of its static members or checks an `instanceof`. Pi imports the class as soon as it loads the
 * API module, and pi-coding-agent's compaction imports the OpenAI Responses module up front, so a
 * class read at import would load the SDK for every Session, whatever its provider.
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
