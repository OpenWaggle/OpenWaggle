import type {
  HOST_UI_REVISION_34_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_34_PROVIDER_SIGN_IN_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/provider-sign-in'
import type { DrainDecisions } from './drain-decisions'

/** Package E decides each of its read-only and settling channels here. */
export const PROVIDER_SIGN_IN_DRAIN_DECISIONS = {
  // Read Pi's auth.json through a model runtime that loads no extension; Pi refreshes an expired
  // token, the same refresh a Run's request makes.
  'auth:get-account-info': 'admitted',
  'auth:get-account-infos': 'admitted',
  // The names in web-search-keys.json, read without the keychain, as mcp:list-secrets.
  'web-search:list-keys': 'admitted',
  // A sign-in waiting for a pasted code holds the drain open until it is answered or cancelled.
  'auth:submit-code': 'settles',
  'auth:cancel-oauth': 'settles',
  // One short write to auth.json or web-search-keys.json; nothing keeps running after it.
  'auth:set-api-key': 'settles',
  'auth:disconnect': 'settles',
  'web-search:save-key': 'settles',
  'web-search:remove-key': 'settles',
} as const satisfies DrainDecisions<
  typeof HOST_UI_REVISION_34_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_34_PROVIDER_SIGN_IN_SETTLING_CHANNELS
>
