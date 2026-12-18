/**
 * The provider APIs the emitted Pi provider APIs module holds, as its entry reads them. The
 * module's build writes it (`openwaggle:pi-provider-apis`, scripts/vite/pi-provider-apis-lazy-module.ts):
 * a function per API, by its path inside pi-ai's dist, that requires the API's module when called,
 * since an import would run every API as the file loads.
 */
declare module 'openwaggle:pi-provider-apis' {
  export const piProviderApis: Readonly<Record<string, () => object>>
}
