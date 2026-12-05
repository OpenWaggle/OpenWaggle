import { sessionIdFromReference } from '@shared/utils/session-link'
import { CommandCliUsageError } from './command-cli-option-contract'

export function required(value: string | undefined, label: string) {
  if (!value) throw new CommandCliUsageError(`Missing ${label}.`)
  return value
}

export function sessionArgument(value: string | undefined, label: string) {
  return sessionIdFromReference(required(value, label), label)
}
