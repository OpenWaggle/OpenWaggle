import { useState } from 'react'

/**
 * A question's answer, held by the card rather than by its field. A docked question folds to its
 * line on Hide, which unmounts the field: held there, what the user typed or chose was gone when
 * they opened the question again.
 */
export interface HeldAnswer {
  /** What the user typed or chose; `null` until they do, so the field shows its default. */
  readonly value: string | null
  readonly set: (value: string) => void
}

export function useHeldAnswer() {
  const [value, set] = useState<string | null>(null)
  const answer: HeldAnswer = { value, set }
  return answer
}
