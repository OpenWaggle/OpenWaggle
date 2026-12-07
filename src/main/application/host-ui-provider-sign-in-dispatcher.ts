import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS,
  MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS,
} from '@shared/types/host-ui-machine-channels/provider-sign-in'
import {
  cancelProviderSignInOperation,
  disconnectProviderOperation,
  getProviderAccountInfoOperation,
  getProviderAccountInfosOperation,
  setProviderApiKeyOperation,
  startProviderSignInOperation,
  submitProviderSignInCodeOperation,
} from '../auth/provider-sign-in-operations'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import { oneInput, twoInputs } from './host-ui-operation-validation'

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
    .exhaustive()
}

export function dispatchProviderSignInMachineOperation(
  channel: (typeof MACHINE_V1_PROVIDER_SIGN_IN_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
