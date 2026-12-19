import { hostHandle } from './typed-ipc'

export function registerProvidersHandlers() {
  hostHandle('providers:get-models')
  // The Session Summary's Usage section (#511): the Host reads the provider, the window relays.
  hostHandle('providers:get-usage')
}
