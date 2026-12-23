import type { Rule } from '@oxlint/plugins'

// @openwaggle/ts-match/eslint ships `no-switch` but no else-if rule, so this one stays local.
export const preferMatchOverElseIfRule: Rule = {
  meta: {
    type: 'suggestion',
    messages: {
      preferMatch:
        'Else-if chains are disallowed; use match/matchBy from @openwaggle/ts-match or guard clauses.',
    },
  },
  create(context) {
    return {
      IfStatement(node) {
        if (node.alternate?.type !== 'IfStatement') {
          return
        }

        context.report({
          node,
          messageId: 'preferMatch',
        })
      },
    }
  },
}
