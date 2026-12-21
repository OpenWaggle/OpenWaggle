import type { SessionId } from '@shared/types/brand'
import type { WaggleConfig } from '@shared/types/waggle'
import { createLogger } from '../../logger'

const logger = createLogger('waggle-run-service')

export function extractFilePath(input: unknown) {
  if (input == null || typeof input !== 'object') return ''
  const path = 'path' in input ? input.path : 'filePath' in input ? input.filePath : ''
  return typeof path === 'string' ? path : ''
}

export function logWaggleStart(input: {
  readonly sessionId: SessionId
  readonly config: WaggleConfig
}) {
  logger.info('Starting Pi-native Waggle collaboration', {
    sessionId: input.sessionId,
    agents: input.config.agents.map((agent) => agent.label),
    maxTurns: input.config.stop.maxTurns,
    stopEarlyOnAgreement: input.config.stop.stopEarlyOnAgreement,
  })
}
