import { matchBy } from '@diegogbrisa/ts-match'
import { getWindowsSecurityChildEnv } from '../env'
import { runPlatformEffect } from '../platform/platform-services'
import {
  runWindowsPowerShellHelper,
  WINDOWS_POWERSHELL_HELPER_ARGUMENTS,
  windowsPowerShellExecutable,
  windowsPowerShellHelperInput,
  windowsPowerShellHelperOutput,
} from '../windows-powershell-helper'
import { WINDOWS_PIPE_SECURITY_SOURCE } from './windows-pipe-security-source'

const WINDOWS_SECURITY_TIMEOUT_MS = 20_000
const MAX_HELPER_OUTPUT_BYTES = 64 * 1024
const TIMEOUT_STDERR_TAIL_LENGTH = 4_096
const WINDOWS_SID_PATTERN = /^S-1-(?:\d+-)+\d+$/

export type WindowsUserOnlySecurityTarget =
  | { readonly kind: 'directory'; readonly path: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'pipe'; readonly path: string }

export type WindowsUserOnlySecurity = (
  targets: readonly WindowsUserOnlySecurityTarget[],
) => Promise<{ readonly userSid: string }>

export class WindowsUserOnlySecurityTimeoutError extends Error {
  readonly stage: string
  readonly exitCode: number | null
  readonly signalCode: string | null

  constructor(stage: string, exitCode: number | null, signalCode: string | null, stderr: string) {
    super(
      `Timed out applying Windows user-only security. Last stage: ${stage}. ` +
        `Exit code: ${String(exitCode)}; signal: ${String(signalCode)}. ` +
        `Stderr tail: ${JSON.stringify(stderr.slice(-TIMEOUT_STDERR_TAIL_LENGTH))}`,
    )
    this.stage = stage
    this.exitCode = exitCode
    this.signalCode = signalCode
    this.name = 'WindowsUserOnlySecurityTimeoutError'
  }
}

/**
 * The helper ended without proving the user-only descriptor: it failed, Windows or antivirus
 * software stopped it, or it printed no verified SID. `stage` is the last stage it reported.
 */
export class WindowsUserOnlySecurityError extends Error {
  readonly stage: string
  readonly exitCode: number | null
  readonly signalCode: string | null

  constructor(stage: string, exitCode: number | null, signalCode: string | null, stderr: string) {
    super(
      `Windows user-only security verification failed${stderr.trim() ? `: ${stderr.trim()}` : '.'}`,
    )
    this.stage = stage
    this.exitCode = exitCode
    this.signalCode = signalCode
    this.name = 'WindowsUserOnlySecurityError'
  }
}

const WINDOWS_SECURITY_SCRIPT = `
param([string]$RequestJson)
$ErrorActionPreference = 'Stop'

$source = @'
${WINDOWS_PIPE_SECURITY_SOURCE}
'@

function Write-SecurityStage([string]$stage) {
  [Console]::Error.WriteLine('OW_SECURITY_STAGE:' + $stage)
  [Console]::Error.Flush()
}
# Resolving the cmdlet by its module name imports Microsoft.PowerShell.Utility directly. It must
# come before ConvertFrom-Json: with the helper's minimal environment (no PSModulePath), finding
# that cmdlet by command discovery instead takes Windows PowerShell 12-15 seconds on every run.
Write-SecurityStage 'resolve-compiler-command'
$compiler = Get-Command -Name 'Microsoft.PowerShell.Utility\\Add-Type' -CommandType Cmdlet
Write-SecurityStage 'read-input'
$targets = $RequestJson | ConvertFrom-Json
# Only a named pipe needs the compiled helper; compiling it costs this process most of its run.
$pipeTargets = 0
foreach ($target in $targets) {
  if ($target.kind -eq 'pipe') { $pipeTargets += 1 }
}
if ($pipeTargets -gt 0) {
  Write-SecurityStage 'compile'
  & $compiler -TypeDefinition $source -Language CSharp
}
Write-SecurityStage 'identity'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$owner = $identity.User

foreach ($target in $targets) {
  if ($target.kind -eq 'pipe') {
    [void][OpenWagglePipeSecurity]::ProtectAndVerify([string]$target.path)
    continue
  }
  if ($target.kind -eq 'directory') {
    Write-SecurityStage 'directory-set'
    $security = New-Object System.Security.AccessControl.DirectorySecurity
    $inheritance = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
  } elseif ($target.kind -eq 'file') {
    Write-SecurityStage 'file-set'
    $security = New-Object System.Security.AccessControl.FileSecurity
    $inheritance = [System.Security.AccessControl.InheritanceFlags]::None
  } else {
    throw 'Unsupported user-only security target.'
  }
  $security.SetOwner($owner)
  $security.SetAccessRuleProtection($true, $false)
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
    $owner,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    $inheritance,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow)
  [void]$security.AddAccessRule($rule)
  if ($target.kind -eq 'directory') {
    [System.IO.Directory]::SetAccessControl([string]$target.path, $security)
    $verified = [System.IO.Directory]::GetAccessControl([string]$target.path)
  } else {
    [System.IO.File]::SetAccessControl([string]$target.path, $security)
    $verified = [System.IO.File]::GetAccessControl([string]$target.path)
  }
  $rules = @($verified.GetAccessRules($true, $false, [System.Security.Principal.SecurityIdentifier]))
  if (!$verified.AreAccessRulesProtected -or $rules.Count -ne 1 -or
      !$rules[0].IdentityReference.Equals($owner) -or
      $rules[0].AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow -or
      (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne
       [System.Security.AccessControl.FileSystemRights]::FullControl)) {
    throw 'Filesystem user-only DACL verification failed.'
  }
}

Write-SecurityStage 'complete'
[Console]::Out.Write($owner.Value)
`

function lastSecurityStage(stderr: string) {
  const stages = stderr.matchAll(/OW_SECURITY_STAGE:(?<stage>[a-z-]+)/g)
  const { stage = 'startup' } = [...stages].at(-1)?.groups ?? {}
  return stage
}

export const secureWindowsUserOnly: WindowsUserOnlySecurity = async (targets) => {
  if (targets.length === 0) {
    throw new Error('At least one Windows user-only security target is required.')
  }
  const env = getWindowsSecurityChildEnv()
  const outcome = await runPlatformEffect(
    runWindowsPowerShellHelper({
      input: windowsPowerShellHelperInput(WINDOWS_SECURITY_SCRIPT, targets),
      systemRoot: env.SystemRoot,
      env,
      timeoutMs: WINDOWS_SECURITY_TIMEOUT_MS,
      maxOutputBytes: MAX_HELPER_OUTPUT_BYTES,
      outputBound: 'each',
    }),
  )
  return matchBy(outcome, 'kind')
    .with('exited', ({ exitCode, signalCode, stdout, stderr }) => {
      const userSid = windowsPowerShellHelperOutput(stdout)
      if (exitCode !== 0 || !WINDOWS_SID_PATTERN.test(userSid)) {
        throw new WindowsUserOnlySecurityError(
          lastSecurityStage(stderr),
          exitCode,
          signalCode,
          stderr,
        )
      }
      return { userSid }
    })
    .with('timed-out', ({ stderr }) => {
      throw new WindowsUserOnlySecurityTimeoutError(lastSecurityStage(stderr), null, null, stderr)
    })
    .with('output-limit', () => {
      throw new Error('The Windows user-only security helper exceeded its output limit.')
    })
    .with('spawn-failed', 'input-failed', 'output-failed', ({ cause }) => {
      throw cause instanceof Error ? cause : new Error(String(cause))
    })
    .exhaustive()
}

/** The helper's executable, arguments and environment: nothing on its command line but switches. */
function windowsUserOnlySecurityCommand() {
  const env = getWindowsSecurityChildEnv()
  return {
    command: windowsPowerShellExecutable(env.SystemRoot),
    arguments: [...WINDOWS_POWERSHELL_HELPER_ARGUMENTS],
    env,
  }
}

export const windowsUserOnlySecurityCommandForTests = () => ({
  ...windowsUserOnlySecurityCommand(),
  script: WINDOWS_SECURITY_SCRIPT,
})
