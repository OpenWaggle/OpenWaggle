import { act } from '@testing-library/react'

/** Lets the voice hook read the voice model status it asks for on mount (#464). */
export async function settleModelStatus() {
  await act(async () => {})
}
