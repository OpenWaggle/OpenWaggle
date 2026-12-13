/**
 * A dependency installed from a GitHub repository at one commit: `github:<owner>/<repo>#<sha>`,
 * with the full 40-character SHA in lowercase. It is the only pinned form besides an exact
 * version: a branch, a tag, a short SHA or a `semver:` range can move, and other git and tarball
 * specs are not accepted at all. Such a pin has no npm release and no provenance, so it always
 * carries a DEPENDENCIES.md line (docs/dependency-updates.md).
 */
const GITHUB_COMMIT_PIN = /^github:[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#[0-9a-f]{40}$/

export function isGitHubCommitPin(spec: string) {
  return GITHUB_COMMIT_PIN.test(spec)
}
