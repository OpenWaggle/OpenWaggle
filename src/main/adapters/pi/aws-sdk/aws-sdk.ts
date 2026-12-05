/**
 * The AWS SDK in the main bundle: the main build resolves Pi's imports of
 * `@aws-sdk/client-bedrock-runtime`, `@aws-sdk/credential-provider-node`,
 * `@smithy/node-http-handler`, `http-proxy-agent` and `https-proxy-agent` here
 * (scripts/vite/anthropic-bedrock-lazy-modules.ts), so the bundle holds none of them. Pi imports
 * them only from its Bedrock Converse module, which the app loads on the first Bedrock request
 * (pi-bundled-bedrock.ts), so this module, and the file it requires, load then and never at
 * startup. Each export is the SDK's own: Pi constructs the classes, compares the enums' members and
 * reads `BedrockRuntimeServiceException` for `instanceof` on the errors the same file throws.
 *
 * It exports what Pi imports (AWS_SDK_IMPORTS): an import of any other name fails the main build.
 */
import { loadAwsSdkModule } from './aws-sdk-module'

export const {
  BedrockRuntimeClient,
  BedrockRuntimeServiceException,
  CachePointType,
  CacheTTL,
  ConversationRole,
  ConverseStreamCommand,
  ImageFormat,
  StopReason,
  ToolResultStatus,
  defaultProvider,
  NodeHttp2Handler,
  NodeHttpHandler,
  HttpProxyAgent,
  HttpsProxyAgent,
} = loadAwsSdkModule()
