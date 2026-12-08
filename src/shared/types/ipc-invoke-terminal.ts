import type {
  TerminalActivitySnapshot,
  TerminalAttachResult,
  TerminalCloseAssessment,
  TerminalId,
  TerminalInputIdentity,
  TerminalInputIntent,
  TerminalInputReleaseResult,
  TerminalOpenInput,
  TerminalOwnerKey,
  TerminalOwnerMigrationResult,
  TerminalsInDoubt,
  TerminalWriteResult,
} from './terminal'

/** Session terminal invoke channels (ADR 0030). */
export interface IpcTerminalInvokeChannelMap {
  'terminal:get-activity-snapshot': {
    args: []
    return: TerminalActivitySnapshot
  }
  'terminal:open': {
    args: [input: TerminalOpenInput]
    return: TerminalAttachResult
  }
  'terminal:detach': {
    args: [ownerKey: TerminalOwnerKey, terminalId: TerminalId]
    return: undefined
  }
  'terminal:resize': {
    args: [ownerKey: TerminalOwnerKey, terminalId: TerminalId, cols: number, rows: number]
    return: undefined
  }
  'terminal:clear': {
    args: [ownerKey: TerminalOwnerKey, terminalId: TerminalId]
    return: undefined
  }
  'terminal:restart': {
    args: [input: TerminalOpenInput]
    return: TerminalAttachResult
  }
  'terminal:close': {
    args: [ownerKey: TerminalOwnerKey, terminalId: TerminalId, deleteHistory: boolean]
    return: undefined
  }
  'terminal:assess-close': {
    args: [ownerKey: TerminalOwnerKey, terminalId: TerminalId]
    return: TerminalCloseAssessment
  }
  'terminal:write': {
    args: [
      ownerKey: TerminalOwnerKey,
      terminalId: TerminalId,
      data: string,
      identity?: TerminalInputIdentity,
      intent?: TerminalInputIntent,
    ]
    return: TerminalWriteResult
  }
  'terminal:send-input-now': {
    args: [ownerKey: TerminalOwnerKey, terminalId: TerminalId, incarnation?: string]
    return: TerminalInputReleaseResult
  }
  'terminal:migrate-owner': {
    args: [fromOwnerKey: TerminalOwnerKey, toOwnerKey: TerminalOwnerKey]
    return: TerminalOwnerMigrationResult
  }
  /**
   * Internal: the desktop app reports that one page stopped watching terminals (it reloaded,
   * crashed or closed). The Session Host answers it; the renderer never calls it.
   */
  'terminal:detach-surface': {
    args: [pageSurface: string]
    return: undefined
  }
  /** Internal: a clean quit of the desktop app closes every terminal, keeping their history. */
  'terminal:close-all': {
    args: []
    return: undefined
  }
  /** Internal: terminals a previous Host or an older desktop app left in doubt, or null. */
  'terminal:read-in-doubt': {
    args: []
    return: TerminalsInDoubt | null
  }
  /**
   * Internal: the person attests, through Recover desktop tools, that nothing those terminals
   * started is still running (ADR 0049).
   */
  'terminal:recover-in-doubt': {
    args: []
    return: undefined
  }
}
