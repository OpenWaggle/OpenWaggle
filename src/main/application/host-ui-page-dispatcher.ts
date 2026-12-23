import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import * as Effect from 'effect/Effect'
import { listOutstandingDesktopNotifications } from './desktop-notifications/desktop-notification-registry'
import { dispatchHostUiMemoryOperation, isHostUiMemoryChannel } from './host-ui-memory-dispatcher'
import { requireHostUiArgCount } from './host-ui-operation-validation'
import {
  dispatchHostUiParallelWaggleOperation,
  isHostUiParallelWaggleChannel,
} from './host-ui-parallel-waggle-dispatcher'
import {
  dispatchHostUiWorktreesOperation,
  isHostUiWorktreesChannel,
} from './host-ui-worktrees-dispatcher'

type PageChannel = Extract<
  HostBackedGuiChannel,
  | `worktrees:${string}`
  | `memory:${string}`
  | `parallel-waggle:${string}`
  | 'desktop-notifications:list'
>

export function isHostUiPageChannel(channel: HostBackedGuiChannel): channel is PageChannel {
  return (
    isHostUiWorktreesChannel(channel) ||
    isHostUiMemoryChannel(channel) ||
    isHostUiParallelWaggleChannel(channel) ||
    channel === 'desktop-notifications:list'
  )
}

/**
 * Pages the Host serves: Settings > Worktrees, Memory and Notifications' outstanding list, and the
 * Waggle Mode page's Parallel Waggle (Lineups, defaults and groups).
 */
export function dispatchHostUiPageOperation(channel: PageChannel, args: readonly unknown[]) {
  if (isHostUiWorktreesChannel(channel)) return dispatchHostUiWorktreesOperation(channel, args)
  if (isHostUiMemoryChannel(channel)) return dispatchHostUiMemoryOperation(channel, args)
  if (isHostUiParallelWaggleChannel(channel)) {
    return dispatchHostUiParallelWaggleOperation(channel, args)
  }
  return requireHostUiArgCount(args, 0).pipe(
    Effect.andThen(Effect.sync(() => listOutstandingDesktopNotifications())),
  )
}
