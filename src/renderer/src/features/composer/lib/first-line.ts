/**
 * The first line of a docked row's text, ending in an ellipsis when more lines follow it. Its
 * closing `.`, `,`, `;` or `:` goes, so "Fix the tests." reads "Fix the tests…" rather than four
 * dots. Queued messages and pending reports show it while closed.
 */
export function firstLineOf(text: string) {
  const [first = '', ...rest] = text.trim().split('\n')
  return rest.length > 0 ? `${first.trim().replace(/[.,;:]+$/u, '')}…` : first.trim()
}
