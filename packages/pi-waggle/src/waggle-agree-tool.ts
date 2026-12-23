import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { WAGGLE_AGREE_TOOL_NAME } from '@openwaggle/waggle-core'
import { Type } from 'typebox'

const MAX_REASON_LENGTH = 500

/**
 * Registers `waggle_agree`, which a Waggle agent calls to say it agrees with the other agent and
 * has nothing left to add. The tool only acknowledges the call: the stop policy reads the call
 * from the turn's messages (`summarizePiWaggleTurnMessages`) and stops the Waggle early when both
 * agents' calls stand (`recordWaggleAgreementTurn`).
 *
 * `isActive` guards a host that registers the tool for more than a Waggle's lifetime: outside a
 * Waggle the call is refused, so the tool never looks like it did something.
 */
export function registerWaggleAgreeTool(
  pi: Pick<ExtensionAPI, 'registerTool'>,
  input: { readonly isActive?: () => boolean } = {},
) {
  pi.registerTool({
    name: WAGGLE_AGREE_TOOL_NAME,
    label: 'Agree',
    description:
      'Say that you agree with the other Waggle agent and have nothing left to add. The Waggle ends early once both agents have called this, unless one of you adds something new afterwards.',
    promptSnippet:
      'Use waggle_agree when you agree with the other agent and have nothing left to add.',
    promptGuidelines: [
      'Call waggle_agree only when you have no remaining concern, correction or work to add.',
      'Give a short reason, and still end your turn with a brief summary of your position.',
    ],
    parameters: Type.Object({
      reason: Type.Optional(
        Type.String({
          description: 'One short sentence on why you have nothing left to add.',
          maxLength: MAX_REASON_LENGTH,
        }),
      ),
    }),
    executionMode: 'sequential',
    execute(_toolCallId, params) {
      if (input.isActive && !input.isActive()) {
        return Promise.resolve({
          content: [{ type: 'text', text: 'waggle_agree only works during a Waggle.' }],
          details: { kind: 'waggle-agree-rejected', reason: 'not-in-waggle' },
          isError: true,
        })
      }
      const reason = params.reason?.trim()
      return Promise.resolve({
        content: [
          {
            type: 'text',
            text: 'Agreement recorded. The Waggle ends early once the other agent has agreed too; finish with a brief summary of your position.',
          },
        ],
        details: { kind: 'waggle-agree', ...(reason ? { reason } : {}) },
      })
    },
  })
}
