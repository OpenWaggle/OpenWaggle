/** Two items join without a list comma. */
const PAIR_LENGTH = 2

/** "a", "a or b", "a, b, or c". */
export function either(items: readonly string[]) {
  if (items.length <= PAIR_LENGTH) return items.join(' or ')
  return `${items.slice(0, -1).join(', ')}, or ${items.at(-1)}`
}

export function both(items: readonly string[]) {
  if (items.length <= PAIR_LENGTH) return items.join(' and ')
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`
}
