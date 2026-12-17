/**
 * How a child script entry reads its job: one JSON argument after the entry's path, data and never
 * code (src/main/adapters/process-entries/child-script-launcher.ts writes it). Entries import only Node built-ins and
 * files like this one, which import nothing else, so the main build bundles each alone and a test
 * runtime can start its TypeScript source. Plain checks rather than Effect Schema keep an entry's
 * file small and its start fast.
 */

/** `process.argv` of a child script: the runtime, the entry's path, then the job. */
const JOB_ARGUMENT_INDEX = 2

/** The exit code of an entry started without a job it can read (EX_USAGE). */
export const INVALID_JOB_EXIT_CODE = 64

/** Whether `value` is an object whose `keys` all hold strings. */
export function hasStringFields<Key extends string>(
  value: unknown,
  keys: readonly Key[],
): value is Readonly<Record<Key, string>> {
  if (typeof value !== 'object' || value === null) return false
  return keys.every((key) => typeof Reflect.get(value, key) === 'string')
}

/** Whether `value` is one of `options`. */
export function isOneOf<Option extends string>(
  value: unknown,
  options: readonly Option[],
): value is Option {
  return typeof value === 'string' && options.some((option) => option === value)
}

function parsedJob(text: string | undefined) {
  if (text === undefined) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/**
 * The job this entry was started with. One it cannot read is reported on stderr and ends the
 * process with `INVALID_JOB_EXIT_CODE`, before the entry touches anything.
 */
export function readChildScriptJob<Job>(
  isJob: (value: unknown) => value is Job,
  argv: readonly string[] = process.argv,
) {
  const job = parsedJob(argv[JOB_ARGUMENT_INDEX])
  if (isJob(job)) return job
  process.stderr.write('The child script was started without a job it can read.\n')
  process.exit(INVALID_JOB_EXIT_CODE)
}
