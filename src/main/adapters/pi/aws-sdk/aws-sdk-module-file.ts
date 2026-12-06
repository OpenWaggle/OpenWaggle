/**
 * The AWS SDK's place in a built app. Pi's Bedrock Converse API builds its client with the AWS SDK
 * (348 KiB in the main bundle, with its credential chain, HTTP handlers and proxy agents), which
 * only a Run on an Amazon Bedrock model needs. The main build keeps it out of the main bundle,
 * which the desktop app, the Session Host and every CLI command read and compile at startup, and
 * emits it to this file beside it (scripts/vite/anthropic-bedrock-lazy-modules.ts). Pi's imports of
 * the packages below resolve to aws-sdk.ts, which requires it.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const AWS_SDK_MODULE_FILE_NAME = 'aws-sdk-module.js'

/**
 * What Pi imports from each package (pi-ai's `dist/api/*.js`), by name, and what each is: the
 * stand-in exports exactly these, read from the emitted file's exports of the same names, which
 * no two packages share. A function Pi calls is a `function`.
 */
export const AWS_SDK_IMPORTS = {
  '@aws-sdk/client-bedrock-runtime': {
    BedrockRuntimeClient: 'class',
    BedrockRuntimeServiceException: 'class',
    CachePointType: 'enum',
    CacheTTL: 'enum',
    ConversationRole: 'enum',
    ConverseStreamCommand: 'class',
    ImageFormat: 'enum',
    StopReason: 'enum',
    ToolResultStatus: 'enum',
  },
  '@aws-sdk/credential-provider-node': { defaultProvider: 'function' },
  '@smithy/node-http-handler': { NodeHttp2Handler: 'class', NodeHttpHandler: 'class' },
  // Pi's Bedrock module builds its proxy agents itself, to hand them to the HTTP handler.
  'http-proxy-agent': { HttpProxyAgent: 'class' },
  'https-proxy-agent': { HttpsProxyAgent: 'class' },
} as const

/** Every name the stand-in exports: the emitted file's exports. */
export const AWS_SDK_MODULE_IMPORTS = {
  ...AWS_SDK_IMPORTS['@aws-sdk/client-bedrock-runtime'],
  ...AWS_SDK_IMPORTS['@aws-sdk/credential-provider-node'],
  ...AWS_SDK_IMPORTS['@smithy/node-http-handler'],
  ...AWS_SDK_IMPORTS['http-proxy-agent'],
  ...AWS_SDK_IMPORTS['https-proxy-agent'],
} as const
