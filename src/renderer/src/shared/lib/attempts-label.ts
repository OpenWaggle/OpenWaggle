/** "1 attempt", "3 attempts": the count with its noun in the right number. */
export function attemptsLabel(count: number) {
  return `${String(count)} ${count === 1 ? 'attempt' : 'attempts'}`
}
