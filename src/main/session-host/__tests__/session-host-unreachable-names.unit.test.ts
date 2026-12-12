import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { SESSION_HOST_UNREACHABLE_ERROR_NAMES } from '@shared/domain/session-host-unreachable'
import { describe, expect, it } from 'vitest'

const MAIN_ROOT = path.resolve(import.meta.dirname, '../..')

/** The `src/main` source files, without tests. */
function mainSources(directory = MAIN_ROOT): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'test-support'
        ? []
        : mainSources(entryPath)
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [entryPath] : []
  })
}

interface ErrorClass {
  readonly className: string
  readonly base: string
  /** The `name` the class gives its errors, when it declares one. */
  readonly errorName: string | undefined
  readonly file: string
}

/** Every class extending an error, with the `name` it declares as a field or in its constructor. */
function errorClasses(files: readonly string[]) {
  return files.flatMap((file) => {
    const source = readFileSync(file, 'utf8')
    const declarations = [...source.matchAll(/^(?:export )?class (\w+) extends (\w+)\b/gmu)]
    return declarations.flatMap((match, index) => {
      const [, className, base] = match
      if (!className || !base?.endsWith('Error')) return []
      const body = source.slice(match.index, declarations[index + 1]?.index ?? source.length)
      const errorName = /(?:readonly name = |this\.name = )'(\w+)'/u.exec(body)?.[1]
      const errorClass: ErrorClass = {
        className,
        base,
        errorName,
        file: path.relative(MAIN_ROOT, file),
      }
      return [errorClass]
    })
  })
}

const allErrorClasses = errorClasses(mainSources())

/**
 * The modules whose errors can end a window's call to the Session Host: the IPC relay, the
 * session-command and Host UI routes, the machine connection, and the Local Session client.
 */
const WINDOW_CALL_PATH =
  /^(?:ipc\/[\w-]+|application\/(?:gui-[\w-]+|configured-host-ui-client)|session-host\/(?:gui-[\w-]+|local-session-client[\w-]*|local-session-host-launcher|local-session-paths))\.ts$/u

/** Errors on that path that waiting does not heal, each with why. */
const HEALED_BY_SOMETHING_ELSE: Readonly<Record<string, string>> = {
  LocalSessionClientProtocolError:
    "the Host's own answer; a stopping Host's refusal is matched by its sentence instead",
  GuiMachineRequestInvalidError: 'the request itself is malformed and fails before it is sent',
  GuiSessionHostRetiredForUpgradeError: 'the window must restart to reach the new Host',
  GatedSenderGoneError: 'the window that asked closed or reloaded, so nothing reads the answer',
  DesktopNativeQuarantinedError: 'desktop tools stay paused until the person recovers them',
  DesktopNativeRecoveryError: 'the Host refused a recovery the person asked for',
  DesktopServiceAttachmentError: 'desktop services failed to attach while the window started',
  SessionPopOutCallerError:
    'a window called a pop-out channel it may not use, before any Host call',
}

/*
 * The renderer tells a Host it cannot reach yet from any other refusal by the error's name in
 * Electron's text. Review of the read backoff (P3): the list was kept by hand and missed
 * GuiSessionCommandNotAttachedError, GuiMachineRequestAbortedError and the unnamed Error a call
 * ends with when the window's Host client is replaced under it. The classes now carry a marker
 * (`SessionHostUnreachableError`), and the list is checked against the classes that carry it.
 */
describe('SESSION_HOST_UNREACHABLE_ERROR_NAMES', () => {
  const marked = allErrorClasses.filter((entry) => entry.base === 'SessionHostUnreachableError')

  it('is the names of exactly the errors that carry the unreachable-Host marker', () => {
    expect(marked.map((entry) => entry.className).toSorted()).toEqual(
      [...SESSION_HOST_UNREACHABLE_ERROR_NAMES].toSorted(),
    )
  })

  it('names each marked error after its class, as Electron shows it', () => {
    for (const entry of marked) expect(entry.errorName, entry.file).toBe(entry.className)
  })

  it('leaves no error on a window call path to the Host undecided', () => {
    const undecided = allErrorClasses
      .filter((entry) => WINDOW_CALL_PATH.test(entry.file))
      .filter((entry) => entry.base !== 'SessionHostUnreachableError')
      .map((entry) => entry.className)
      .filter((className) => !(className in HEALED_BY_SOMETHING_ELSE))

    expect(undecided).toEqual([])
  })

  it('reads the window call path it audits', () => {
    const audited = allErrorClasses
      .filter((entry) => WINDOW_CALL_PATH.test(entry.file))
      .map((entry) => entry.className)
    expect(audited).toEqual(expect.arrayContaining(Object.keys(HEALED_BY_SOMETHING_ELSE)))
    expect(audited).toEqual(expect.arrayContaining([...SESSION_HOST_UNREACHABLE_ERROR_NAMES]))
  })
})
