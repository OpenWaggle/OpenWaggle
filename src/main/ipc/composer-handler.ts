import { hostHandle } from './typed-ipc'

/** `@`-mention suggestions read the project in the Session Host (ADR 0079). */
export function registerComposerHandlers() {
  hostHandle('composer:file-suggest')
}
