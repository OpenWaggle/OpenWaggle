/** State a process must hold once: the count every caller adds to, like a lock's holders. */
export const counter = { value: 0 }

export function bump() {
  counter.value += 1
  return counter.value
}
