import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS,
  MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS,
} from '@shared/types/host-ui-machine-channels/provider-sign-in'
import { hostSecretImportItemsSchema } from '@shared/schemas/host-secret-import'
import * as Effect from 'effect/Effect'
import {
  cancelProviderSignInOperation,
  disconnectProviderOperation,
  getProviderAccountInfoOperation,
  getProviderAccountInfosOperation,
  setProviderApiKeyOperation,
  startProviderSignInOperation,
  submitProviderSignInCodeOperation,
} from '../auth/provider-sign-in-operations'
import {
  listWebSearchKeysOperation,
  removeWebSearchKeyOperation,
  saveWebSearchKeyOperation,
} from '../auth/web-search-key-operations'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard } from './host-ui-area-dispatch'
import { oneInput, requireHostUiArgCount, twoInputs } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

/** Provider sign-in, credentials and web search keys in the Session Host (ADR 0079, package E). */
export const isHostUiProviderSignInChannel = areaChannelGuard(
  HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS,
)
export const isProviderSignInMachineChannel = areaChannelGuard(MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)

export function dispatchHostUiProviderSignInOperation(
  channel: (typeof HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS)[number],
  args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return match(channel)
    .with('auth:start-oauth', () => oneInput(args, startProviderSignInOperation))
    .with('auth:submit-code', () => twoInputs(args, submitProviderSignInCodeOperation))
    .with('auth:cancel-oauth', () => oneInput(args, cancelProviderSignInOperation))
    .with('auth:set-api-key', () => twoInputs(args, setProviderApiKeyOperation))
    .with('auth:disconnect', () => oneInput(args, disconnectProviderOperation))
    .with('auth:get-account-info', () => oneInput(args, getProviderAccountInfoOperation))
    .with('auth:get-account-infos', () => oneInput(args, getProviderAccountInfosOperation))
    .with('web-search:list-keys', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(listWebSearchKeysOperation())),
    )
    .with('web-search:save-key', () => oneInput(args, saveWebSearchKeyOperation))
    .with('web-search:remove-key', () => oneInput(args, removeWebSearchKeyOperation))
    .exhaustive()
}

/** The desktop app's move of the keychain-sealed Host secrets (ADR 0084). */
function importSealedHostSecretsOperation(input: unknown) {
  return decodeSessionOperationArgument(hostSecretImportItemsSchema, input).pipe(
    Effect.flatMap((items) =>
      Effect.tryPromise({
        try: async () => {
          const { importHostSecrets } = await import('../adapters/secrets/host-secret-import')
          return importHostSecrets(items)
        },
        catch: (cause) =>
          new Error('The Session Host could not save the moved secrets.', { cause }),
      }),
    ),
  )
}

export function dispatchProviderSignInMachineOperation(
  channel: (typeof MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)[number],
  args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return match(channel)
    .with('secrets:import-sealed', () => oneInput(args, importSealedHostSecretsOperation))
    .exhaustive()
}
