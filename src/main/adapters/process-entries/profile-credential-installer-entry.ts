/**
 * Installs a profile credential in the directory this process was started in, after checking that
 * directory is the one the parent bound (profile-credential-bound-installer.ts). The new content
 * arrives on fd 3; a replaced credential must still be the one the parent authorized, or it is put
 * back (profile-credential-installer.ts). The main build emits it as
 * `PROFILE_CREDENTIAL_INSTALLER_FILE_NAME` (scripts/vite/main-worker-entries.ts); the parent
 * starts it by path with its job as data.
 *
 * Protocol: it writes `ready`, then waits for one line on stdin (the parent's validation).
 */
import fs from 'node:fs'
import { readChildScriptJob } from '../../child-script-job.ts'
import { credentialIdentity, installCredential } from './profile-credential-installer.ts'
import {
  isProfileCredentialInstallerJob,
  UNBOUND_DIRECTORY_EXIT_CODE,
} from '../../session-host/profile-credential-installer-job.ts'

const job = readChildScriptJob(isProfileCredentialInstallerJob)

if (credentialIdentity(fs.statSync('.')) !== job.expectedDirectory) {
  process.exit(UNBOUND_DIRECTORY_EXIT_CODE)
}
process.stdout.write('ready')
process.stdin.once('data', () => {
  const exitCode = installCredential(job, fs, (text) => process.stderr.write(text))
  if (exitCode !== undefined) process.exitCode = exitCode
})
process.stdin.resume()
