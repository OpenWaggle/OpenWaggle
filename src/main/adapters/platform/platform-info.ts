/**
 * What the operating system says about this machine and account (ADR 0083). No Effect service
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

/** Node's platform name; the same as `process.platform`, read here so tests can replace it. */
export function osPlatform() {
  return os.platform()
}

export function systemUptimeSeconds() {
  return os.uptime()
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
