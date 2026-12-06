/**
 * What the main build builds aws-sdk-module.js from (scripts/vite/anthropic-bedrock-lazy-modules.ts):
 * the names Pi's Bedrock module imports from each AWS SDK package and proxy agent
 * (AWS_SDK_IMPORTS), from the package Pi's own import resolves to. The `pi-ai-dependency:`
 * specifiers name Pi's dependencies, which the app cannot name directly.
 */
export {
  BedrockRuntimeClient,
  BedrockRuntimeServiceException,
  CachePointType,
  CacheTTL,
  ConversationRole,
  ConverseStreamCommand,
  ImageFormat,
  StopReason,
  ToolResultStatus,
} from 'pi-ai-dependency:@aws-sdk/client-bedrock-runtime'
export { defaultProvider } from 'pi-ai-dependency:@aws-sdk/credential-provider-node'
export { NodeHttp2Handler, NodeHttpHandler } from 'pi-ai-dependency:@smithy/node-http-handler'
export { HttpProxyAgent } from 'pi-ai-dependency:http-proxy-agent'
export { HttpsProxyAgent } from 'pi-ai-dependency:https-proxy-agent'
