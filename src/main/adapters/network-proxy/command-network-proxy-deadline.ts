const MS_PER_SECOND = 1_000

/**
 * The problem `applied` answers, or one for a proxy step still running after `timeoutMs`. Only the
 * standalone `openwaggle update` bounds its step this way (ADR 0107), so this stays out of the
 * desktop bundle that `setup` and `providers` share.
 */
export async function withinProxyDeadline(applied: Promise<string | null>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(() => {
      resolve(`The proxy was not applied within ${timeoutMs / MS_PER_SECOND} seconds`)
    }, timeoutMs)
  })
  return await Promise.race([applied, late]).finally(() => clearTimeout(timer))
}
