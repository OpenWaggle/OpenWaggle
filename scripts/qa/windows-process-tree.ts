import { execFile, type ExecFileException } from 'node:child_process'
import { Schema, SchemaCheck } from '@shared/schema'

const WINDOWS_PROCESS_COMMAND_TIMEOUT_MS = 3_000

export interface WindowsProcessIdentity {
  readonly processId: number
  readonly creationDate: string
}

export interface WindowsProcessRecord extends WindowsProcessIdentity {
  readonly parentProcessId: number
}

/** One process row of the PowerShell CIM query. */
const windowsProcessRecordSchema = Schema.Struct({
  processId: Schema.Number.pipe(Schema.check(SchemaCheck.int())),
  parentProcessId: Schema.Number.pipe(Schema.check(SchemaCheck.int())),
  creationDate: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
})

function parseWindowsProcessRecord(value: unknown) {
  if (!Schema.is(windowsProcessRecordSchema)(value) || Array.isArray(value)) return null
  const { processId, parentProcessId, creationDate } = value
  if (!Number.isSafeInteger(processId) || !Number.isSafeInteger(parentProcessId)) return null
  const record: WindowsProcessRecord | null = { processId, parentProcessId, creationDate }
  return record
}

class WindowsProcessInventoryError extends Error {
  readonly timedOut: boolean

  constructor(error: ExecFileException, elapsedMs: number) {
    const timedOut =
      error.killed === true &&
      error.signal === 'SIGTERM' &&
      error.code == null &&
      elapsedMs >= WINDOWS_PROCESS_COMMAND_TIMEOUT_MS
    const code =
      typeof error.code === 'number' && Number.isSafeInteger(error.code)
        ? String(error.code)
        : typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code)
          ? error.code
          : 'unavailable'
    const signal =
      typeof error.signal === 'string' && /^SIG[A-Z0-9]{1,16}$/u.test(error.signal)
        ? error.signal
        : 'unavailable'
    super(
      `Windows process inventory failed: ${timedOut ? 'timeout' : 'process-error'}; elapsedMs=${elapsedMs}; code=${code}; signal=${signal}; killed=${error.killed === true}.`,
    )
    this.name = 'WindowsProcessInventoryError'
    this.timedOut = timedOut
  }
}

function queryWindowsProcessRecords() {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$records = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object {',
    '  [pscustomobject]@{',
    '    processId = [uint32]$_.ProcessId;',
    '    parentProcessId = [uint32]$_.ParentProcessId;',
    '    creationDate = $_.CreationDate.ToUniversalTime().ToString("O")',
    '  }',
    '})',
    '[Console]::Out.Write((ConvertTo-Json -InputObject $records -Compress))',
  ].join('\n')
  return new Promise<string>((resolve, reject) => {
    const startedAt = Date.now()
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: WINDOWS_PROCESS_COMMAND_TIMEOUT_MS, windowsHide: true },
      (error, stdout) =>
        error
          ? reject(new WindowsProcessInventoryError(error, Math.max(0, Date.now() - startedAt)))
          : resolve(stdout),
    )
  })
}

async function readWindowsProcessRecords() {
  let output: string
  try {
    output = await queryWindowsProcessRecords()
  } catch (error) {
    if (!(error instanceof WindowsProcessInventoryError) || !error.timedOut) throw error
    // Cold WMI startup can outlast one query. Retry only this read, never a mutation.
    output = await queryWindowsProcessRecords()
  }
  const parsed: unknown = JSON.parse(output)
  if (!Array.isArray(parsed)) {
    throw new Error('Windows process snapshot was not an array.')
  }
  const records: WindowsProcessRecord[] = []
  for (const value of parsed) {
    const record = parseWindowsProcessRecord(value)
    if (record === null) throw new Error('Windows process snapshot contained an invalid record.')
    records.push(record)
  }
  return records
}

export function snapshotWindowsTreeFromRecords(
  rootPid: number,
  records: readonly WindowsProcessRecord[],
) {
  const treePids = new Set([rootPid])
  let previousSize = -1
  while (treePids.size !== previousSize) {
    previousSize = treePids.size
    for (const record of records) {
      if (treePids.has(record.parentProcessId)) treePids.add(record.processId)
    }
  }
  return records
    .filter((record) => treePids.has(record.processId))
    .map(({ processId, creationDate }) => ({ processId, creationDate }))
}

function sameWindowsProcess(identity: WindowsProcessIdentity, record: WindowsProcessRecord) {
  return identity.processId === record.processId && identity.creationDate === record.creationDate
}

export function windowsTreeSnapshotExited(
  snapshot: readonly WindowsProcessIdentity[],
  current: readonly WindowsProcessRecord[],
) {
  return snapshot.every(
    (identity) => !current.some((record) => sameWindowsProcess(identity, record)),
  )
}

export async function snapshotWindowsProcessTree(rootPid: number) {
  return snapshotWindowsTreeFromRecords(rootPid, await readWindowsProcessRecords())
}

export async function verifyWindowsProcessTreeExit(snapshot: readonly WindowsProcessIdentity[]) {
  return windowsTreeSnapshotExited(snapshot, await readWindowsProcessRecords())
}

function taskkill(pid: number, force: boolean) {
  const arguments_ = ['/PID', String(pid), '/T']
  if (force) arguments_.push('/F')
  return new Promise<void>((resolve, reject) => {
    execFile(
      'taskkill.exe',
      arguments_,
      { timeout: WINDOWS_PROCESS_COMMAND_TIMEOUT_MS, windowsHide: true },
      (error) => (error ? reject(error) : resolve()),
    )
  })
}

export async function terminateWindowsProcessTree(
  rootPid: number,
  snapshot: readonly WindowsProcessIdentity[],
  force: boolean,
) {
  const root = snapshot.find((identity) => identity.processId === rootPid)
  const ordered = [...(root ? [root] : []), ...snapshot.filter((identity) => identity !== root)]
  const failures: unknown[] = []
  for (const identity of ordered) {
    const current = await readWindowsProcessRecords()
    if (!current.some((record) => sameWindowsProcess(identity, record))) continue
    try {
      await taskkill(identity.processId, force)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) {
    throw new AggregateError(failures, 'Windows process-tree termination commands failed.')
  }
}
