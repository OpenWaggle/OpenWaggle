export const AGENT_AUTHORIZATION_MODES = ['yolo', 'ask-for-approval'] as const

export type AgentAuthorizationMode = (typeof AGENT_AUTHORIZATION_MODES)[number]

/**
 * The default access mode of a new install. An install that never chose a mode before this became
 * the default keeps YOLO (`withInitialAuthorizationMode` in the settings store, ADR 0023).
 */
export const DEFAULT_AGENT_AUTHORIZATION_MODE: AgentAuthorizationMode = 'ask-for-approval'

export const AGENT_AUTHORIZATION_MODE_LABELS = {
  yolo: 'YOLO (Full Access)',
  'ask-for-approval': 'Ask for Approval',
} satisfies Record<AgentAuthorizationMode, string>

export function isAgentAuthorizationMode(value: unknown): value is AgentAuthorizationMode {
  return value === 'yolo' || value === 'ask-for-approval'
}
