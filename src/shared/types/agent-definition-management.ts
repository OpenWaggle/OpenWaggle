import type {
  AgentDefinitionCatalogItem,
  AgentDefinitionDocument,
  AgentDefinitionImportSource,
  AgentDefinitionScope,
} from './agent-definition'

export type AgentDefinitionWritableScope = AgentDefinitionScope

export type AgentDefinitionImportFieldDisposition =
  | 'mapped'
  | 'defaulted'
  | 'dropped'
  | 'incompatible'
  | 'user-choice'

export interface AgentDefinitionImportFieldPlan {
  readonly sourceField: string
  readonly targetField?: string
  readonly disposition: AgentDefinitionImportFieldDisposition
  readonly detail: string
  readonly sourceValue?: unknown
  readonly mappedValue?: unknown
}

export interface AgentDefinitionImportPlan {
  readonly schemaVersion: 1
  readonly sourceTool: AgentDefinitionImportSource
  readonly sourcePath: string
  readonly sourceDigest: string
  readonly sourceName?: string
  readonly targetScope: AgentDefinitionWritableScope
  readonly destinationPath: string
  readonly status: 'ready' | 'blocked' | 'conflict'
  readonly fields: readonly AgentDefinitionImportFieldPlan[]
  readonly diagnostics: readonly string[]
  readonly document?: AgentDefinitionDocument
  readonly existingContentDigest?: string
  /**
   * True when a person should look at this import before it is installed: the plan is blocked
   * or would replace a definition, or a field was dropped or translated only approximately
   * (see `reviewReasons`). A presentation-only field the source tool uses for its own UI, such
   * as `color`, never sets it.
   */
  readonly needsReview: boolean
  /** One sentence per reason, in field order; empty when `needsReview` is false. */
  readonly reviewReasons: readonly string[]
}

/** Agent definition files of other tools found on this computer, each planned for import. */
export interface AgentDefinitionImportDiscoveryRequest {
  /** Also look in this project's folders. Leave it out before a project is chosen. */
  readonly projectPath?: string
  /** Where the plans would install; `user` (the default) needs no project. */
  readonly targetScope?: AgentDefinitionWritableScope
}

export interface AgentDefinitionImportDiscoveryError {
  readonly sourcePath: string
  readonly sourceTool: AgentDefinitionImportSource
  readonly message: string
}

export interface AgentDefinitionImportDiscovery {
  /** One plan per file found, in the order of the folders searched. */
  readonly plans: readonly AgentDefinitionImportPlan[]
  /** Files found but not planned (unreadable, too large, a link out of its folder). */
  readonly errors: readonly AgentDefinitionImportDiscoveryError[]
  /** True when a folder held more files than the scan reads; the rest were skipped. */
  readonly truncated: boolean
}

/** Where an import installs: any scope inside a project, or the user scope without one. */
type AgentDefinitionImportTarget =
  | {
      readonly projectPath: string
      readonly targetScope: AgentDefinitionWritableScope
    }
  | {
      readonly projectPath?: never
      readonly targetScope: 'user'
    }

export type AgentDefinitionManagementCommand =
  | { readonly operation: 'list'; readonly projectPath: string }
  | {
      readonly operation: 'write'
      readonly projectPath: string
      readonly scope: AgentDefinitionWritableScope
      readonly document: AgentDefinitionDocument
      readonly replaceExisting?: boolean
      readonly expectedContentDigest?: string
    }
  | {
      readonly operation: 'duplicate'
      readonly projectPath: string
      readonly sourceName: string
      readonly targetName: string
      readonly targetScope: AgentDefinitionWritableScope
    }
  | {
      readonly operation: 'delete'
      readonly projectPath: string
      readonly name: string
      readonly scope: AgentDefinitionWritableScope
      readonly expectedContentDigest?: string
    }
  | ({
      readonly operation: 'import-plan'
      readonly sourcePath: string
      readonly sourceTool?: AgentDefinitionImportSource | 'auto'
      readonly sourceName?: string
    } & AgentDefinitionImportTarget)
  | ({
      readonly operation: 'import-apply'
      readonly sourcePath: string
      readonly sourceTool?: AgentDefinitionImportSource | 'auto'
      readonly sourceName?: string
      readonly expectedSourceDigest: string
      readonly replaceExisting?: boolean
      readonly expectedContentDigest?: string
    } & AgentDefinitionImportTarget)
  | {
      readonly operation: 'refresh-plan'
      readonly projectPath: string
      readonly name: string
      readonly scope?: AgentDefinitionWritableScope
    }
  | {
      readonly operation: 'refresh-apply'
      readonly projectPath: string
      readonly name: string
      readonly scope?: AgentDefinitionWritableScope
      readonly expectedSourceDigest: string
      readonly expectedContentDigest: string
      readonly replaceModified?: boolean
    }

export type AgentDefinitionManagementOutcome =
  | {
      readonly operation: 'list'
      readonly items: readonly AgentDefinitionCatalogItem[]
    }
  | {
      readonly operation: 'write' | 'duplicate' | 'delete' | 'import-apply' | 'refresh-apply'
      readonly name: string
      readonly scope: AgentDefinitionWritableScope
      readonly destinationPath: string
      readonly contentDigest?: string
    }
  | {
      readonly operation: 'import-plan' | 'refresh-plan'
      readonly plan: AgentDefinitionImportPlan
    }
