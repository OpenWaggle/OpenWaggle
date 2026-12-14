import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type { ExtensionInvokeInput } from '@shared/types/extension-broker'
import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import { constantTimeEqual, hmacSha256 } from '../adapters/platform/hashing'
import { randomBytes } from '../adapters/platform/random'

const BINDING_SECRET_BYTES = 32

const BINDING_SECRET = randomBytes(BINDING_SECRET_BYTES)

type ExtensionInvocationBindingIdentity = Pick<
  ExtensionContributionRegistryEntry,
  | 'extensionId'
  | 'contributionId'
  | 'family'
  | 'packagePath'
  | 'contentHash'
  | 'projectPaths'
  | 'sessionId'
>

function bindingPayload(input: ExtensionInvocationBindingIdentity) {
  return JSON.stringify({
    extensionId: input.extensionId,
    contributionId: input.contributionId,
    family: input.family,
    packagePath: input.packagePath,
    contentHash: input.contentHash,
    projectPaths: [...input.projectPaths].sort(),
    sessionId: input.sessionId ?? null,
  })
}

export function issueExtensionInvocationBinding(input: ExtensionInvocationBindingIdentity) {
  return hmacSha256(BINDING_SECRET, bindingPayload(input), 'hex')
}

export function matchesExtensionInvocationBinding(
  entry: ExtensionContributionRegistryEntry,
  candidate: string | undefined,
) {
  if (!candidate) return false
  return constantTimeEqual(issueExtensionInvocationBinding(entry), candidate)
}

export function invocationHasMountedSessionBinding(
  entry: ExtensionContributionRegistryEntry | null,
  invocation: ExtensionInvokeInput,
  invocationBinding: string | undefined,
) {
  if (invocation.capability !== OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.RESOURCES) {
    return true
  }
  if (
    !entry ||
    invocation.scope.kind !== 'session' ||
    entry.sessionId !== invocation.scope.sessionId
  ) {
    return false
  }
  return matchesExtensionInvocationBinding(entry, invocationBinding)
}
