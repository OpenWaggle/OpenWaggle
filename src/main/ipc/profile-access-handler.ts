import { hostHandle } from './typed-ipc'

/**
 * CLI profiles and their credentials belong to the Session Host's computer (ADR 0079): the Host
 * stages the credential under its state root and records the profile in one operation.
 */
export function registerProfileAccessHandlers() {
  hostHandle('access-profiles:manage')
}
