import type {
  HOST_UI_REVISION_35_TERMINAL_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_TERMINAL_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/terminal'
import type { DrainDecisions } from './drain-decisions'

/**
 * Terminals answer no Host UI channel: every terminal request is a machine frame (ADR 0079), so
 * there is nothing to decide here. A draining Host still answers the machine channels the
 * terminal area lists as interactive or read-only, so open terminals keep working until it stops,
 * and the desktop app's quit can still close them.
 */
export const TERMINAL_DRAIN_DECISIONS = {} satisfies DrainDecisions<
  typeof HOST_UI_REVISION_35_TERMINAL_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_35_TERMINAL_SETTLING_CHANNELS
>
