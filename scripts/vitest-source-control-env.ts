import { resolve } from 'node:path'

/**
 * Source-control host resolution reads the gh and glab config files (ADR 0048). Tests point both
 * CLIs at a directory that does not exist, so no test reads the developer's own sign-ins. The
 * Provider credential resolver also reads the token variables (ADR 0098), so they are emptied: a
 * CI runner's `GITHUB_TOKEN` must never reach the GitHub API driver from a test.
 */
export const ISOLATED_SOURCE_CONTROL_CLI_ENV = {
  GH_CONFIG_DIR: resolve('.vitest-no-source-control-cli-config/gh'),
  GLAB_CONFIG_DIR: resolve('.vitest-no-source-control-cli-config/glab'),
  GH_TOKEN: '',
  GITHUB_TOKEN: '',
  GH_ENTERPRISE_TOKEN: '',
  GITHUB_ENTERPRISE_TOKEN: '',
  GH_HOST: '',
  GITLAB_TOKEN: '',
  GITLAB_ACCESS_TOKEN: '',
  GITLAB_PRIVATE_TOKEN: '',
}
