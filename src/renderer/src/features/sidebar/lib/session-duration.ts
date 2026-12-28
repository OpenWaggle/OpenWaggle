const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60
const PAD_WIDTH = 2

/**
 * Format an elapsed run duration concisely for sidebar cards (`42s`, `3m 14s`, `1h 05m`).
 * Returns an empty string for sub-second or negative durations so newly started runs do not flash `0s`.
 */
export function formatSessionDuration(durationMs: number | undefined) {
  if (durationMs === undefined || !Number.isFinite(durationMs)) return ''
  const totalSeconds = Math.floor(Math.max(0, durationMs) / MS_PER_SECOND)
  if (totalSeconds < 1) return ''
  if (totalSeconds < SECONDS_PER_MINUTE) return `${String(totalSeconds)}s`
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE)
  const seconds = totalSeconds % SECONDS_PER_MINUTE
  if (totalMinutes < MINUTES_PER_HOUR) {
    return `${String(totalMinutes)}m ${String(seconds).padStart(PAD_WIDTH, '0')}s`
  }
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR)
  const minutes = totalMinutes % MINUTES_PER_HOUR
  return `${String(hours)}h ${String(minutes).padStart(PAD_WIDTH, '0')}m`
}
