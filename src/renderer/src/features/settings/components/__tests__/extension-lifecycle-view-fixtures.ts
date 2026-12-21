import type { ExtensionLifecycleView } from '@shared/types/extensions'

/** A found extension with no record: on, and running (ADR 0095). */
export const RUNNING_LIFECYCLE: ExtensionLifecycleView = {
  enabled: true,
  running: true,
  buildStatus: 'not-run',
  buildLog: null,
  loadFailed: false,
  diagnostics: [],
}

/** An extension the person turned off. */
export const DISABLED_LIFECYCLE: ExtensionLifecycleView = {
  ...RUNNING_LIFECYCLE,
  enabled: false,
  running: false,
}
