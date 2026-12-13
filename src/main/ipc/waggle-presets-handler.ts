import { hostHandle } from './typed-ipc'

/** Waggle presets are Pi files on the Session Host's disk (ADR 0079); the window relays them. */
export function registerWagglePresetsHandlers() {
  hostHandle('waggle-presets:list')
  hostHandle('waggle-presets:save')
  hostHandle('waggle-presets:delete')
}
