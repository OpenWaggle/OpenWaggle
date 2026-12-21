/**
 * Reporting a listed extension (decision Q42, ADR 0096): the GitHub issue form
 * `.github/ISSUE_TEMPLATE/extension-report.yml`, opened with the entry's facts filled in. Browse
 * and the website's extensions page link to the same address. Dependency-free and alias-free,
 * like the rest of this folder, because the website imports it by relative path.
 */
import type { ExtensionDirectoryEntry } from './contract'

/** Where a new issue is opened. */
const EXTENSION_REPORT_NEW_ISSUE_URL = 'https://github.com/OpenWaggle/OpenWaggle/issues/new'

/** The issue form's file name in `.github/ISSUE_TEMPLATE/`. */
export const EXTENSION_REPORT_TEMPLATE = 'extension-report.yml'

/** The issue form's title prefix; the report adds the extension's name. */
const EXTENSION_REPORT_TITLE_PREFIX = '[Extension report] '

/**
 * The new-issue address of the report form, with the title and the form's `extension-id`,
 * `repository` and `version` fields filled in from the entry.
 */
export function extensionReportUrl(entry: ExtensionDirectoryEntry) {
  const parameters: readonly (readonly [name: string, value: string])[] = [
    ['template', EXTENSION_REPORT_TEMPLATE],
    ['title', `${EXTENSION_REPORT_TITLE_PREFIX}${entry.name}`],
    ['extension-id', entry.id],
    ['repository', entry.repository],
    ['version', entry.version],
  ]
  const query = parameters.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
  return `${EXTENSION_REPORT_NEW_ISSUE_URL}?${query}`
}
