/**
 * The packages aws-sdk-module-entry.ts re-exports from, as it names them. They come with Pi rather
 * than as the app's dependencies, so TypeScript cannot find them from the app's source; the main
 * build resolves each to the package Pi's own import resolves to (`PI_AI_DEPENDENCY_ALIAS`,
 * scripts/vite/anthropic-bedrock-lazy-modules.ts). The shapes are checked where the emitted file
 * is loaded (aws-sdk-module.ts).
 */
declare module 'pi-ai-dependency:@aws-sdk/client-bedrock-runtime' {
  export const BedrockRuntimeClient: unknown
  export const BedrockRuntimeServiceException: unknown
  export const CachePointType: unknown
  export const CacheTTL: unknown
  export const ConversationRole: unknown
  export const ConverseStreamCommand: unknown
  export const ImageFormat: unknown
  export const StopReason: unknown
  export const ToolResultStatus: unknown
}

declare module 'pi-ai-dependency:@aws-sdk/credential-provider-node' {
  export const defaultProvider: unknown
}

declare module 'pi-ai-dependency:@smithy/node-http-handler' {
  export const NodeHttp2Handler: unknown
  export const NodeHttpHandler: unknown
}

declare module 'pi-ai-dependency:http-proxy-agent' {
  export const HttpProxyAgent: unknown
}

declare module 'pi-ai-dependency:https-proxy-agent' {
  export const HttpsProxyAgent: unknown
}
