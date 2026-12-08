import { isMachineChannelAdmittedWhileDraining } from '@shared/types/host-ui-machine-channels/revision-35'
import { MACHINE_V1_TERMINAL_CHANNELS } from '@shared/types/host-ui-machine-channels/terminal'
import { describe, expect, it } from 'vitest'

/**
 * What a draining Session Host answers for each terminal channel. A drain must not cost a person
 * a running shell: they can type, reattach after switching Session or reloading, clear and close.
 * It starts no new shell: `terminal:restart` is refused here, and `terminal:open` is refused
 * inside the open when it would start one (`TerminalNewShellRefusedError`).
 */
const ANSWERED_WHILE_DRAINING = {
  'terminal:get-activity-snapshot': true,
  'terminal:open': true,
  'terminal:detach': true,
  'terminal:resize': true,
  'terminal:clear': true,
  'terminal:restart': false,
  'terminal:assess-close': true,
  'terminal:close': true,
  'terminal:write': true,
  'terminal:send-input-now': true,
  'terminal:migrate-owner': true,
  'terminal:detach-surface': true,
  'terminal:close-all': true,
  'terminal:read-in-doubt': true,
  'terminal:recover-in-doubt': false,
} satisfies Record<(typeof MACHINE_V1_TERMINAL_CHANNELS)[number], boolean>

describe('terminal channels on a draining Session Host', () => {
  it.each(MACHINE_V1_TERMINAL_CHANNELS)('%s', (channel) => {
    expect(isMachineChannelAdmittedWhileDraining(channel)).toBe(ANSWERED_WHILE_DRAINING[channel])
  })
})
