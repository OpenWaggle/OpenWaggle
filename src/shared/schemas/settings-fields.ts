import { PERCENT_BASE } from '@shared/constants/math'
import {
  ALWAYS_LOADED_LIMITS,
  MEMORY_EXISTING_USER_SETUP_STATES,
  NOTE_LOAD_KINDS,
} from '@shared/constants/memory'
import { PI_SESSION_CONTINUATION_CHOICES } from '@shared/pi-session-continuation'
import { Schema, SchemaCheck } from '@shared/schema'
import { appearancePreferencesSchema } from '@shared/schemas/appearance-preferences'
import {
  browserPreviewAppearanceSchema,
  browserPreviewRecordingFrameRateSchema,
  browserPreviewViewportSchema,
  browserPreviewZoomFactorSchema,
} from '@shared/schemas/browser-preview-controls'
import { browserProfileIdSchema, browserProfilesSchema } from '@shared/schemas/browser-profile'
import { parseSessionTitleModelSetting } from '@shared/session-title-model'
import { AGENT_AUTHORIZATION_MODES } from '@shared/types/agent-authorization'
import { WORKSPACE_KINDS } from '@shared/types/git'
import {
  BROWSER_LINK_TARGETS,
  DIFF_SYNTAX_THEMES,
  DIFF_VIEWS,
  MAX_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS_LENGTH,
  MAX_WORKTREE_BRANCH_PREFIX_LENGTH,
  PI_CACHE_WARMING_MODES,
  WORKTREE_BRANCH_NAMING_MODES,
} from '@shared/types/settings'
import { UPDATE_CHANNELS } from '@shared/types/update-channel'
import { WHISPER_LANGUAGE_CODES } from '@shared/voice-languages'
import { desktopNotificationSettingsSchema } from './desktop-notification'
import { providerRestrictionScopeSchema } from './provider-restriction-scope'
import {
  extensionPanelShortcutBindingsSchema,
  shortcutBindingsSchema,
  shortcutRulesSchema,
} from './settings-shortcuts'
import { sourceControlSettingsFields } from './settings-source-control'
import { webSearchSettingsSchema } from './web-search'
import { automaticWorktreeRemovalSettingsSchema } from './worktree-inventory'

const positiveIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
)
const nonNegativeIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)
const stringRecordSchema = Schema.Record(Schema.String, Schema.String)
const togglesByProjectSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Boolean),
)
/** A project's Memory switches (#622 decision 10); a missing one is its default. */
const projectMemorySettingsSchema = Schema.Struct({
  usePersonalNotes: Schema.optionalKey(Schema.Boolean),
  keepProjectNotes: Schema.optionalKey(Schema.Boolean),
})

/** Syntax theme selection for every present and future app appearance variant. */
export const syntaxThemeSelectionsSchema = Schema.Struct({
  light: Schema.String,
  dark: Schema.String,
  'high-contrast-light': Schema.String,
  'high-contrast-dark': Schema.String,
})

/** A Title model as a patch carries it: Automatic, Off, or a provider/model reference. */
export const sessionTitleModelInputSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => parseSessionTitleModelSetting(value) !== null, {
      message: 'Title model must be automatic, off, or a provider/model reference.',
    }),
  ),
)

/**
 * Every persisted setting as a patch or a stored row carries it: the single source of both the
 * update schema (each field optional) and the Settings document (each field required, with model
 * references branded). Model references are plain strings here; the settings service brands them.
 */
export const settingsWireFields = {
  selectedModel: Schema.String,
  favoriteModels: Schema.Array(Schema.String),
  /** User-curated canonical Pi model refs ("provider/modelId") shown in the composer picker. */
  enabledModels: Schema.Array(Schema.String),
  projectPath: Schema.NullOr(Schema.String),
  /** Release channel followed by both desktop and CLI update checks. */
  updateChannel: Schema.Literals(UPDATE_CHANNELS),
  /** Whether this install sends anonymous Usage statistics and error reports (ADR 0046). */
  usageStatisticsEnabled: Schema.Boolean,
  /** Whether the one-time GitHub star prompt has been dismissed or completed. */
  githubStarPromptDismissed: Schema.Boolean,
  /** Whether a project with no icon of its own may show its Git host owner's public avatar. */
  useGitHostProjectAvatars: Schema.Boolean,
  /** Automatic worktree removal (ADR 0060): off by default, app-wide. */
  automaticWorktreeRemoval: automaticWorktreeRemovalSettingsSchema,
  /** Settings → Notifications (ADR 0062): on by default, app-wide. */
  desktopNotifications: desktopNotificationSettingsSchema,
  /** Whether every Session offers Pi's codemode tool, which runs scripts that call several tools. */
  codemodeEnabled: Schema.Boolean,
  /** When Pi keeps provider prompt caches warm (Pi's `cacheWarming`). */
  cacheWarming: Schema.Literals(PI_CACHE_WARMING_MODES),
  /** Context-window usage percentage at which Pi automatically compacts. */
  compactionThresholdPercent: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(1, PERCENT_BASE)),
  ),
  /** Title model: Automatic, Off, or the model that generates Session titles. */
  sessionTitleModel: sessionTitleModelInputSchema,
  /** Chat instructions (ADR 0076): added after the opening in every Chat; empty adds nothing. */
  chatInstructions: Schema.String,
  /**
   * Memory (#622): whether Chats read and save Personal notes. On for a new profile; a profile
   * that had Sessions when Memory shipped keeps it off until the person chooses (decision 17).
   */
  memoryInChats: Schema.Boolean,
  /**
   * Memory (#622): the folder Comb keeps Personal notes in, and each project's, by project path;
   * null or no entry keeps the default in user data. Changing one does not move notes.
   */
  memoryCombFolders: Schema.Struct({
    personal: Schema.NullOr(Schema.String),
    projects: stringRecordSchema,
  }),
  /** Memory: "Use my Personal notes in projects". Set like `memoryInChats` (decision 17). */
  memoryPersonalNotesInProjects: Schema.Boolean,
  /** Memory: whether the dialog that offers Memory to an existing user is still to be shown. */
  memoryExistingUserSetup: Schema.Literals(MEMORY_EXISTING_USER_SETUP_STATES),
  /** Memory: the always-loaded limit in tokens, for each set of notes separately. */
  memoryAlwaysLoadedLimit: Schema.Literals(ALWAYS_LOADED_LIMITS),
  /** Memory: each project's switches, by project path; a project not listed has the defaults. */
  memoryByProject: Schema.Record(Schema.String, projectMemorySettingsSchema),
  /** Memory (#622 decision 2): "Ask me before saving" puts every note save behind an approval. */
  memoryAskBeforeSaving: Schema.Boolean,
  /**
   * Usage limits (#735): the person's standing answer to a Usage-limit pause on a provider usage
   * limit with a known reset: at the reset, the Run tries again on the same model. Off by default.
   */
  resumeAtUsageLimitReset: Schema.Boolean,
  /** Memory: the saved row that shows the one-time explanation, and whether it was dismissed. */
  memoryFirstSaveExplanation: Schema.NullOr(
    Schema.Struct({ toolCallId: Schema.String, dismissed: Schema.Boolean }),
  ),
  /**
   * Memory (ADR 0097): which providers are on, by provider key; a key not listed is its default,
   * Comb on and an extension provider off.
   */
  memoryProvidersEnabled: Schema.Record(Schema.String, Schema.Boolean),
  /** Memory (ADR 0097): the provider key new notes are saved to; Comb by default. */
  memorySaveDestination: Schema.String,
  /**
   * Memory (ADR 0097): pins OpenWaggle keeps for a provider that cannot pin notes itself, by
   * provider key, then set (`personal` or `project:<path>`), then the provider's note ID.
   */
  memoryProviderPins: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Literals(NOTE_LOAD_KINDS))),
  ),
  recentProjects: Schema.Array(Schema.String),
  /** Starred project paths the new session modal lists first (CONTEXT.md, "Favorite project"). */
  favoriteProjects: Schema.Array(Schema.String),
  skillTogglesByProject: togglesByProjectSchema,
  /** Named Agent definitions are enabled by default; false disables that name for one project. */
  agentDefinitionTogglesByProject: togglesByProjectSchema,
  projectDisplayNames: stringRecordSchema,
  /**
   * Personal Project default models (ADR 0074), keyed by canonical project path and set only in
   * Settings. Stored in the app DB; the shared default is `defaultModel` in the project's file.
   */
  selectedModelsByProject: stringRecordSchema,
  /**
   * App-wide provider restrictions: a provider's boolean choice, or the reserved `only` list
   * that permits exactly the named providers. Restricts which providers a project's Sessions
   * may use (CONTEXT.md, "Provider restriction").
   */
  providerRestrictions: providerRestrictionScopeSchema,
  /** Path scopes of provider restrictions by canonical absolute path, nearest containing wins. */
  providerRestrictionsByPath: Schema.Record(Schema.String, providerRestrictionScopeSchema),
  /** Aliased project paths recorded before canonicalization: alias -> canonical target. Lets removals resolve identities after the aliased path stops existing. */
  projectPathAliases: stringRecordSchema,
  /** Default authorization mode applied to new sessions unless a project default overrides it. */
  defaultAuthorizationMode: Schema.Literals(AGENT_AUTHORIZATION_MODES),
  /** Default Workspace kind applied to new sessions (ADR 0010). */
  defaultWorkspaceKind: Schema.Literals(WORKSPACE_KINDS),
  /** Whether new Session worktrees fetch and branch from the base branch's tracked remote tip. */
  newWorktreesStartFromOrigin: Schema.Boolean,
  /**
   * Whether new Session worktrees use copy-on-write cloning (APFS) and a bounded pre-warmed
   * staging worktree when available, falling back to standard Git checkout otherwise.
   */
  fastWorktreeCheckout: Schema.Boolean,
  /** How new Session worktree branches are named: prefixed prompt slug, custom instructions, or off. */
  worktreeBranchNamingMode: Schema.Literals(WORKTREE_BRANCH_NAMING_MODES),
  /** Branch prefix applied in `prefix` worktree naming mode (default `ow`). */
  worktreeBranchPrefix: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(MAX_WORKTREE_BRANCH_PREFIX_LENGTH)),
  ),
  /** Free-form instructions for LLM branch naming when `worktreeBranchNamingMode` is `custom`. */
  worktreeBranchCustomInstructions: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(MAX_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS_LENGTH)),
  ),
  /** Custom root folder for newly created managed worktrees; null uses `~/.openwaggle/worktrees`. */
  worktreesDirectory: Schema.NullOr(
    Schema.String.pipe(
      Schema.check(
        Schema.makeFilter((value) => {
          const trimmed = value.trim()
          if (trimmed.length === 0) return true
          return /^(?:~(?:[/\\].*)?|\/|[a-zA-Z]:[/\\]|\\\\)/u.test(trimmed)
        }),
      ),
    ),
  ),
  /** Syntax theme for diff code text (ADR 0016). */
  diffSyntaxTheme: Schema.Literals(DIFF_SYNTAX_THEMES),
  /** Syntax theme selection for every present and future app appearance variant. */
  syntaxThemeSelections: syntaxThemeSelectionsSchema,
  /** Diff view layout: unified or split. */
  diffView: Schema.Literals(DIFF_VIEWS),
  /** Wrap long diff lines instead of scrolling horizontally. */
  diffWrapLines: Schema.Boolean,
  /** Keep the Panel rail on the window's right edge while the Right panel is closed (ADR 0043). */
  rightPanelRailVisibleWhenClosed: Schema.Boolean,
  /** Default maximum number of active direct Worker Runs for one parent Session. */
  sessionHostParentConcurrencyLimit: positiveIntegerSchema,
  /** Optional project-specific parent concurrency limits keyed by canonical project path. */
  sessionHostParentConcurrencyLimitsByProject: Schema.Record(Schema.String, positiveIntegerSchema),
  /**
   * App-global maximum number of active Runs of agents' work: every Run of a Worker or of a root
   * agents created, launched or forked, and an agent's Run in a Session the person made. The
   * person's Runs in Sessions the person made never count toward it, and a Run the person starts
   * is never refused by it.
   */
  sessionHostRunCeiling: positiveIntegerSchema,
  /** How long an idle Session Host remains alive after its final liveness owner disappears. */
  sessionHostIdleGracePeriodMs: nonNegativeIntegerSchema,
  /** Whether OpenWaggle-hosted agents receive launch and spawn operations by default. */
  multiAgentEnabled: Schema.Boolean,
  /** Optional project overrides for model-initiated launch and spawn capability. */
  multiAgentEnabledByProject: Schema.Record(Schema.String, Schema.Boolean),
  /**
   * The Pi continuation choice this person remembered per project (ADR 0051); a project without
   * one asks. Kept in the app's own settings, never in a project's settings file.
   */
  piSessionContinuationByProject: Schema.Record(
    Schema.String,
    Schema.Literals(PI_SESSION_CONTINUATION_CHOICES),
  ),
  /** Default destination for http(s) links opened from Session surfaces. */
  browserLinkTarget: Schema.Literals(BROWSER_LINK_TARGETS),
  /** User-created persistent browser profiles; built-ins are resolved at runtime. */
  browserProfiles: browserProfilesSchema,
  /** Storage profile used when opening a new in-app browser tab. */
  browserDefaultProfileId: browserProfileIdSchema,
  /** Viewport applied before a new browser guest paints. */
  browserDefaultViewport: browserPreviewViewportSchema,
  /** Page zoom applied before a new browser guest paints. */
  browserDefaultZoomFactor: browserPreviewZoomFactorSchema,
  /** Preferred colour scheme applied before a new browser guest paints. */
  browserDefaultAppearance: browserPreviewAppearanceSchema,
  /** Capture rate for user and agent preview recordings. */
  browserRecordingFrameRate: browserPreviewRecordingFrameRateSchema,
  /** Whether an agent-opened preview appears in the floating chat player by default. */
  browserAutoShowFloatingPreview: Schema.Boolean,
  /** Whether Pi sessions receive the collaborative browser tools and instructions. */
  enableAgentBrowserAccess: Schema.Boolean,
  /** Settings > Web search (ADR 0077): on by default, app-wide. Keys are not here. */
  webSearch: webSearchSettingsSchema,
  /**
   * Settings > General > Voice language (#512): the Whisper language code voice input transcribes
   * as. `null` until the person picks one: voice input then uses the operating system's language
   * when Whisper supports it, otherwise English.
   */
  voiceLanguage: Schema.NullOr(Schema.Literals(WHISPER_LANGUAGE_CODES)),
  /** User overrides layered above the active Appearance package defaults. */
  appearancePreferences: appearancePreferencesSchema,
  ...sourceControlSettingsFields,
  /** Derived compatibility view for surfaces that display one representative binding. */
  shortcutBindings: shortcutBindingsSchema,
  /** User shortcuts for extension side panels keyed by stable Right panel surface id (ADR 0043). */
  extensionPanelShortcutBindings: extensionPanelShortcutBindingsSchema,
  /** Canonical ordered built-in command rules. Later active rules win. */
  shortcutRules: shortcutRulesSchema,
}
