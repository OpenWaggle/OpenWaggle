import type { QueryClient } from '@tanstack/react-query'

/*
 * Rounds of one request's reads (ADR 0108). A done write reads the request again at once, then
 * the Host publishes `change-requests-changed` for the write, and again for what that read found
 * changed: three rounds of the same sections in about a second. A round asked for while one of
 * that request runs, or while one waits to start, joins one round `READ_ROUND_GAP_MS` after the
 * running one settles. The Host gathers a request's changes for 250 ms before its event, so the
 * events a round causes land before that one starts. A write's own round never waits: the person
 * sees what they wrote as the write finishes.
 */

/** How long after a round of a request's reads settles another one waits. */
export const READ_ROUND_GAP_MS = 300

interface RequestRounds {
  running: number
  wanted: boolean
  timer: ReturnType<typeof setTimeout> | null
}

type ReadKeys = (keys: readonly string[]) => Promise<unknown>

const ROUNDS = new WeakMap<QueryClient, Map<string, RequestRounds>>()

function roundsOf(queryClient: QueryClient, key: string) {
  let byKey = ROUNDS.get(queryClient)
  if (byKey === undefined) {
    byKey = new Map()
    ROUNDS.set(queryClient, byKey)
  }
  let rounds = byKey.get(key)
  if (rounds === undefined) {
    rounds = { running: 0, wanted: false, timer: null }
    byKey.set(key, rounds)
  }
  return rounds
}

function schedule(rounds: RequestRounds, delay: number, run: () => void) {
  rounds.timer = setTimeout(() => {
    rounds.timer = null
    rounds.wanted = false
    run()
  }, delay)
}

function startRound(queryClient: QueryClient, key: string, read: ReadKeys): Promise<unknown> {
  const rounds = roundsOf(queryClient, key)
  // This round reads after whatever a waiting one was for.
  if (rounds.timer !== null) clearTimeout(rounds.timer)
  rounds.timer = null
  rounds.wanted = false
  rounds.running += 1
  return read([key]).finally(() => {
    rounds.running -= 1
    if (rounds.running > 0) return
    if (rounds.wanted) {
      schedule(rounds, READ_ROUND_GAP_MS, () => void startRound(queryClient, key, read))
      return
    }
    // Nothing runs or waits: a request read once does not stay in the map.
    ROUNDS.get(queryClient)?.delete(key)
  })
}

/** Reads these requests at once, as a write does, and resolves once they are read. */
export function readRoundsNow(queryClient: QueryClient, keys: Iterable<string>, read: ReadKeys) {
  return Promise.all([...keys].map((key) => startRound(queryClient, key, read)))
}

/** Reads these requests at once, or in the round after the one that runs or waits. */
export function readRoundsSoon(queryClient: QueryClient, keys: Iterable<string>, read: ReadKeys) {
  for (const key of keys) {
    const rounds = roundsOf(queryClient, key)
    if (rounds.running === 0 && rounds.timer === null) {
      void startRound(queryClient, key, read)
    } else {
      rounds.wanted = true
    }
  }
}

/**
 * Drops the rounds waiting for this client, whose events stopped, and the entries left with
 * nothing to run. A running round's entry stays until the round settles, which deletes it.
 */
export function stopReadRounds(queryClient: QueryClient) {
  const byKey = ROUNDS.get(queryClient)
  for (const [key, rounds] of byKey ?? []) {
    if (rounds.timer !== null) clearTimeout(rounds.timer)
    rounds.timer = null
    rounds.wanted = false
    if (rounds.running === 0) byKey?.delete(key)
  }
}
