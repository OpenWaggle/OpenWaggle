import { describe, expect, it, vi } from 'vitest'
import { AWS_SDK_IMPORTS, AWS_SDK_MODULE_IMPORTS } from '../aws-sdk-module-file'
import * as standIn from '../aws-sdk'

/** Each name Pi imports, as a distinct value the stand-in must pass on as it is. */
const sdk = vi.hoisted(() => {
  const names = [
    'BedrockRuntimeClient',
    'BedrockRuntimeServiceException',
    'CachePointType',
    'CacheTTL',
    'ConversationRole',
    'ConverseStreamCommand',
    'ImageFormat',
    'StopReason',
    'ToolResultStatus',
    'defaultProvider',
    'NodeHttp2Handler',
    'NodeHttpHandler',
    'HttpProxyAgent',
    'HttpsProxyAgent',
  ]
  return Object.fromEntries(names.map((name) => [name, { name }]))
})

vi.mock('../aws-sdk-module', () => ({ loadAwsSdkModule: vi.fn(() => sdk) }))

/** What the main bundle resolves Pi's imports of the AWS SDK packages to. */
describe('the stand-in for the AWS SDK', () => {
  // Pi constructs the client and its command, compares the enums' members, and reads
  // `BedrockRuntimeServiceException` for `instanceof`: each must be the SDK's own.
  it('exports the names Pi imports, each the SDK export of that name itself', () => {
    expect(Object.keys(standIn).toSorted()).toEqual(Object.keys(AWS_SDK_MODULE_IMPORTS).toSorted())
    for (const name of Object.keys(AWS_SDK_MODULE_IMPORTS)) {
      expect(Reflect.get(standIn, name)).toBe(sdk[name])
    }
  })

  // One stand-in answers for every package, so two packages exporting one name would hand Pi one
  // package's export for the other's.
  it('answers for packages that export no name in common', () => {
    const perPackage = Object.values(AWS_SDK_IMPORTS).flatMap((imports) => Object.keys(imports))

    expect(perPackage).toHaveLength(Object.keys(AWS_SDK_MODULE_IMPORTS).length)
  })
})
