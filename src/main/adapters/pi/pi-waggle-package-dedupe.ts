import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { LoadExtensionsResult } from '@earendil-works/pi-coding-agent'
import { Schema } from '@shared/schema'

/**
 * Packages a Pi user installs for the `pi` command whose extension OpenWaggle runs itself.
 * `@openwaggle/pi-waggle`'s default extension drops every Waggle request and turn message from the
 * model's context, starts its own Waggle Runs from the Session's Waggle mode, and registers
 * `/waggle`, so alongside OpenWaggle's Waggle it would take the Run's messages away and run a
 * second loop. `pi-web-access` and OpenWaggle's fork of it would register a second `web_search`
 * that reads `web-search.json` and the environment instead of OpenWaggle's settings.
 */
const PACKAGES_OPENWAGGLE_RUNS = new Set([
  '@openwaggle/pi-waggle',
  'pi-web-access',
  '@openwaggle/web-access',
])
/** A `package.json` with a `name`. */
const namedPackageSchema = Schema.Struct({ name: Schema.String })

function packageName(directory: string) {
  try {
    const manifest: unknown = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
    return Schema.is(namedPackageSchema)(manifest) ? manifest.name : undefined
  } catch {
    return undefined
  }
}

/** The name of the package an extension file belongs to: the nearest named `package.json`. */
function owningPackageName(filePath: string) {
  let directory = path.dirname(filePath)
  let name = packageName(directory)
  while (name === undefined && path.dirname(directory) !== directory) {
    directory = path.dirname(directory)
    name = packageName(directory)
  }
  return name
}

function isFileExtension(extensionPath: string) {
  return path.isAbsolute(extensionPath)
}

/** The loaded extensions without those of an installed package OpenWaggle runs itself. */
export function withoutInstalledOpenWagglePackages(base: LoadExtensionsResult) {
  const extensions = base.extensions.filter((extension) => {
    if (!isFileExtension(extension.resolvedPath)) return true
    const name = owningPackageName(extension.resolvedPath)
    return name === undefined || !PACKAGES_OPENWAGGLE_RUNS.has(name)
  })
  return extensions.length === base.extensions.length ? base : { ...base, extensions }
}
