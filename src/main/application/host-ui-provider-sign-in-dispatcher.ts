import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS,
  MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS,
} from '@shared/types/host-ui-machine-channels/provider-sign-in'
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
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import { oneInput, requireHostUiArgCount, twoInputs } from './host-ui-operation-validation'

/** Provider sign-in, credentials and web search keys in the Session Host (ADR 0079, package E). */
export const isHostUiProviderSignInChannel = areaChannelGuard(
  HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS,
)
export const isProviderSignInMachineChannel = areaChannelGuard(MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)

export function dispatchHostUiProviderSignInOperation(
  channel: (typeof HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS)[number],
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

export function dispatchProviderSignInMachineOperation(
  channel: (typeof MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
