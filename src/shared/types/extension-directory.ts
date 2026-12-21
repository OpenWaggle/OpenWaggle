import type { ExtensionDirectory } from '@shared/extensions-directory/contract'
import type { SchemaType } from '@shared/schema'
import type { extensionDirectoryInputSchema } from '@shared/schemas/extension-install'

export type ExtensionDirectoryInput = SchemaType<typeof extensionDirectoryInputSchema>

/**
 * Where the list Browse shows came from (issue #671, ADR 0096): openwaggle.ai now, the copy kept
 * from an earlier fetch, the copy this release shipped, or an automation run's file.
 */
export type ExtensionDirectoryOrigin = 'published' | 'cache' | 'snapshot' | 'override'

export interface ExtensionDirectoryView {
  readonly directory: ExtensionDirectory
  readonly origin: ExtensionDirectoryOrigin
  /** When the list shown was fetched from openwaggle.ai (epoch ms); null for the shipped copy. */
  readonly fetchedAt: number | null
  /** Why a newer list could not be fetched, when one was asked for and the fetch failed. */
  readonly refreshError: string | null
}
