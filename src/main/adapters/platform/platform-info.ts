/**
 * What the operating system says about this machine and account (ADR 0089). No Effect service
 * covers these, so this module is the one place main code reads `node:os`. Every value is read
 * when asked, never cached at load: the Host restores its temporary folder at startup, and tests
 * move the home folder.
 */
import os from 'node:os'

export function homeDirectory() {
  return os.homedir()
}

export function temporaryDirectory() {
  return os.tmpdir()
}

/** This machine's host name, as the system gives it. */
export function hostName() {
  return os.hostname()
}

/** Every address of every network interface of this machine, as the system writes it. */
export function networkAddresses() {
  return Object.values(os.networkInterfaces()).flatMap((addresses) =>
    (addresses ?? []).map((address) => address.address),
  )
}

/** Node's platform name; the same as `process.platform`, read here so tests can replace it. */
export function osPlatform() {
  return os.platform()
}

/** Available hardware concurrency, read here so main code stays off `node:os` (ADR 0089). */
export function availableCpuCount() {
  return os.availableParallelism()
}

/**
 * What separates the folders of a PATH-like list on `platform` (this system by default): `;` on
 * Windows, `:` elsewhere. `environment-paths.ts` writes it out once more, because the boot shim
 * loads that module before any adapter.
 */
export function pathListDelimiter(platform: NodeJS.Platform = os.platform()) {
  return platform === 'win32' ? ';' : ':'
}

export function systemUptimeSeconds() {
  return os.uptime()
}

/**
 * Who this process acts as when it opens a file: its effective user and group, and every group it
 * belongs to. Undefined on Windows, which has no POSIX ids.
 */
export function processCredentials() {
  if (process.platform === 'win32' || !process.geteuid || !process.getegid) return undefined
  const credentials: ProcessCredentials = {
    uid: process.geteuid(),
    gid: process.getegid(),
    groups: process.getgroups?.() ?? [],
  }
  return credentials
}

export interface ProcessCredentials {
  readonly uid: number
  readonly gid: number
  readonly groups: readonly number[]
}

/** The account this process runs as; throws where the system has no entry for it. */
export function currentUserInfo() {
  return os.userInfo()
}

/** The number this system gives `signal`, or undefined where it has none. */
export function signalNumber(signal: NodeJS.Signals) {
  const signals: Partial<Record<NodeJS.Signals, number>> = os.constants.signals
  return signals[signal]
}

/** The operating system's release, as the system names it (`24.6.0` on macOS 15.6). */
export function osRelease() {
  return os.release()
}
