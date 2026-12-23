import * as SchemaCheck from './schema-checks.js'
import * as Schema from 'effect/Schema'
import { OPENWAGGLE_EXTENSION, OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import { MANIFEST_JSON_SCHEMA } from './manifest-json-schema.js'
import { OPEN_URL_SCHEME } from './open-url-scheme.js'

export const extensionNonEmptyStringSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter((value) => value.trim().length > 0 || 'Must not be empty.', {
      toJsonSchema: () => MANIFEST_JSON_SCHEMA.NON_EMPTY,
    }),
  ),
)

function isExtensionId(value: string) {
  if (value.length > OPENWAGGLE_EXTENSION.LIMITS.ID_MAX_LENGTH) {
    return `Must be at most ${OPENWAGGLE_EXTENSION.LIMITS.ID_MAX_LENGTH} characters.`
  }
  return (
    OPENWAGGLE_EXTENSION.PATTERNS.ID.test(value) ||
    'Use lowercase letters, numbers, dots, underscores, and dashes; start with a letter or number.'
  )
}

function isContributionId(value: string) {
  if (value.length > OPENWAGGLE_EXTENSION.LIMITS.CONTRIBUTION_ID_MAX_LENGTH) {
    return `Must be at most ${OPENWAGGLE_EXTENSION.LIMITS.CONTRIBUTION_ID_MAX_LENGTH} characters.`
  }
  return (
    OPENWAGGLE_EXTENSION.PATTERNS.CONTRIBUTION_ID.test(value) ||
    'Use lowercase letters, numbers, dots, underscores, dashes, and forward slashes; start with a letter or number.'
  )
}

function isSemverVersion(value: string) {
  return (
    OPENWAGGLE_EXTENSION.PATTERNS.SEMVER_VERSION.test(value) ||
    'Must be a semantic version such as 1.2.3.'
  )
}

function isPortableRelativePath(value: string) {
  const trimmed = value.trim()
  if (trimmed.length === 0) return 'Must not be empty.'
  if (value !== trimmed) return 'Must not have leading or trailing whitespace.'
  if (trimmed.length > OPENWAGGLE_EXTENSION.LIMITS.RELATIVE_PATH_MAX_LENGTH) {
    return `Must be at most ${OPENWAGGLE_EXTENSION.LIMITS.RELATIVE_PATH_MAX_LENGTH} characters.`
  }
  if (trimmed.includes(OPENWAGGLE_EXTENSION.PATH.NUL_CHARACTER)) {
    return 'Must not contain NUL bytes.'
  }
  if (
    trimmed.startsWith(OPENWAGGLE_EXTENSION.PATH.POSIX_SEPARATOR) ||
    trimmed.startsWith(OPENWAGGLE_EXTENSION.PATH.WINDOWS_SEPARATOR) ||
    OPENWAGGLE_EXTENSION.PATTERNS.WINDOWS_ABSOLUTE_PATH.test(trimmed)
  ) {
    return 'Must be relative to the extension package root.'
  }

  const segments = trimmed
    .replaceAll(
      OPENWAGGLE_EXTENSION.PATH.WINDOWS_SEPARATOR,
      OPENWAGGLE_EXTENSION.PATH.POSIX_SEPARATOR,
    )
    .split(OPENWAGGLE_EXTENSION.PATH.POSIX_SEPARATOR)
  return (
    !segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === OPENWAGGLE_EXTENSION.PATH.CURRENT_DIRECTORY_SEGMENT ||
        segment === OPENWAGGLE_EXTENSION.PATH.RELATIVE_PARENT_SEGMENT,
    ) || 'Must not contain empty, "." or ".." path segments.'
  )
}

export function isBuildCommand(value: string) {
  if (value.length > OPENWAGGLE_EXTENSION.LIMITS.BUILD_COMMAND_MAX_LENGTH) {
    return `Must be at most ${OPENWAGGLE_EXTENSION.LIMITS.BUILD_COMMAND_MAX_LENGTH} characters.`
  }
  if (value.includes(OPENWAGGLE_EXTENSION.PATH.NUL_CHARACTER)) {
    return 'Must not contain NUL bytes.'
  }
  return (!value.includes('\n') && !value.includes('\r')) || 'Must be a single command line.'
}

export function isRuntimeRequirementBinary(value: string) {
  const trimmed = value.trim()
  if (value !== trimmed) return 'Must not have leading or trailing whitespace.'
  if (value.length > OPENWAGGLE_EXTENSION.LIMITS.RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH) {
    return `Must be at most ${OPENWAGGLE_EXTENSION.LIMITS.RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH} characters.`
  }
  if (value.includes(OPENWAGGLE_EXTENSION.PATH.NUL_CHARACTER)) {
    return 'Must not contain NUL bytes.'
  }
  if (value.includes('\n') || value.includes('\r')) return 'Must be a single executable name.'
  return (
    (!value.includes(OPENWAGGLE_EXTENSION.PATH.POSIX_SEPARATOR) &&
      !value.includes(OPENWAGGLE_EXTENSION.PATH.WINDOWS_SEPARATOR)) ||
    'Must be an executable name, not a path.'
  )
}

const REFUSED_OPEN_URL_SCHEMES: ReadonlySet<string> = new Set(OPEN_URL_SCHEME.REFUSED)

/**
 * Why OpenWaggle never opens a note link with `scheme` (lowercase, without the colon) for an
 * extension, or null when the extension may declare it in `openUrlSchemes`. The Host runs the same
 * rule again before it opens a link, so a manifest read before a rule changed opens nothing more.
 */
export function openUrlSchemeProblem(scheme: string) {
  if (scheme.length > OPEN_URL_SCHEME.MAX_LENGTH) {
    return `Must be at most ${OPEN_URL_SCHEME.MAX_LENGTH} characters.`
  }
  if (!OPEN_URL_SCHEME.PATTERN.test(scheme)) {
    return 'Must be a URL scheme without the colon: a lowercase letter, then lowercase letters, digits, "+", "-" or ".".'
  }
  if (scheme === OPEN_URL_SCHEME.WEB) return 'https links open without being declared.'
  if (REFUSED_OPEN_URL_SCHEMES.has(scheme)) {
    return `OpenWaggle never opens ${scheme}: links for an extension.`
  }
  if (scheme.startsWith(OPEN_URL_SCHEME.RESERVED_PREFIX)) {
    return `${scheme}: belongs to OpenWaggle itself.`
  }
  return null
}

export function isOpenUrlScheme(value: string) {
  return openUrlSchemeProblem(value) ?? true
}

export function isNetworkOrigin(value: string) {
  const trimmed = value.trim()
  if (value !== trimmed) return 'Must not have leading or trailing whitespace.'
  if (value.length > OPENWAGGLE_EXTENSION.LIMITS.NETWORK_ORIGIN_MAX_LENGTH) {
    return `Must be at most ${OPENWAGGLE_EXTENSION.LIMITS.NETWORK_ORIGIN_MAX_LENGTH} characters.`
  }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'Must be a valid URL origin.'
  }
  if (url.protocol !== 'https:') return 'Must use https.'
  return (
    url.origin === value ||
    'Must be an exact origin without a path, query, fragment, or trailing slash.'
  )
}

export function brokerCapabilityMethodsRule(declaration: {
  readonly id: string
  readonly methods?: readonly string[]
}) {
  const supportedMethods =
    OPENWAGGLE_EXTENSION_BROKER.CAPABILITY_METHODS.find(
      (descriptor) => descriptor.capability === declaration.id,
    )?.methods ?? null
  if (supportedMethods === null) return true
  if (declaration.methods === undefined || declaration.methods.length === 0) {
    return `Built-in broker capability "${declaration.id}" must declare at least one supported method.`
  }

  const unsupportedMethod = declaration.methods.find(
    (declaredMethod) => !supportedMethods.some((method) => method === declaredMethod),
  )
  return (
    unsupportedMethod === undefined ||
    `Built-in broker capability "${declaration.id}" does not support method "${unsupportedMethod}".`
  )
}

function isNotRuntimeModuleContextEntryPath(value: string) {
  const [firstSegment] = value
    .replaceAll(
      OPENWAGGLE_EXTENSION.PATH.WINDOWS_SEPARATOR,
      OPENWAGGLE_EXTENSION.PATH.POSIX_SEPARATOR,
    )
    .split(OPENWAGGLE_EXTENSION.PATH.POSIX_SEPARATOR)
  return (
    firstSegment !== OPENWAGGLE_EXTENSION.RUNTIME_MODULE_PROTOCOL.MODULE_CONTEXT_SEGMENT ||
    `Must not start with the reserved "${OPENWAGGLE_EXTENSION.RUNTIME_MODULE_PROTOCOL.MODULE_CONTEXT_SEGMENT}" runtime module path segment.`
  )
}

export const extensionIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(Schema.makeFilter(isExtensionId, { toJsonSchema: () => MANIFEST_JSON_SCHEMA.ID })),
)
export const extensionContributionIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter(isContributionId, {
      toJsonSchema: () => MANIFEST_JSON_SCHEMA.CONTRIBUTION_ID,
    }),
  ),
)
export const extensionSemverVersionSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter(isSemverVersion, { toJsonSchema: () => MANIFEST_JSON_SCHEMA.SEMVER_VERSION }),
  ),
)
export const extensionRelativePathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter(isPortableRelativePath, {
      toJsonSchema: () => MANIFEST_JSON_SCHEMA.RELATIVE_PATH,
    }),
  ),
)
export const extensionContributionEntryPathSchema = extensionRelativePathSchema.pipe(
  Schema.check(
    Schema.makeFilter(isNotRuntimeModuleContextEntryPath, {
      toJsonSchema: () => MANIFEST_JSON_SCHEMA.ENTRY_PATH,
    }),
  ),
)

const LUCIDE_ICON_NAME_MAX_LENGTH = 64
const LUCIDE_ICON_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const SVG_ICON_FILE_EXTENSION = '.svg'

function isLucideIconName(value: string) {
  if (value.length > LUCIDE_ICON_NAME_MAX_LENGTH) {
    return `Must be at most ${LUCIDE_ICON_NAME_MAX_LENGTH} characters.`
  }
  return (
    LUCIDE_ICON_NAME_PATTERN.test(value) ||
    'Use a Lucide icon name in kebab-case, such as "ticket" or "git-pull-request".'
  )
}

function hasSvgFileExtension(value: string) {
  return (
    value.toLowerCase().endsWith(SVG_ICON_FILE_EXTENSION) ||
    `Must point to a ${SVG_ICON_FILE_EXTENSION} file.`
  )
}

export const extensionLucideIconNameSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(
    Schema.makeFilter(isLucideIconName, {
      toJsonSchema: () => ({
        pattern: LUCIDE_ICON_NAME_PATTERN.source,
        maxLength: LUCIDE_ICON_NAME_MAX_LENGTH,
      }),
    }),
  ),
)
export const extensionSvgIconPathSchema = extensionRelativePathSchema.pipe(
  Schema.check(
    Schema.makeFilter(hasSvgFileExtension, { toJsonSchema: () => MANIFEST_JSON_SCHEMA.SVG_PATH }),
  ),
)
export const extensionCapabilityScopeSchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.CAPABILITY_SCOPES,
)
export const extensionContributionRuntimeSchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIMES,
)
export const extensionExecutionPlacementSchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENTS,
)
export const extensionContributionFamilySchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILIES,
)
export const extensionCommandContributionFamilySchema = Schema.Literals(
  OPENWAGGLE_EXTENSION.COMMAND_CONTRIBUTION_FAMILIES,
)
