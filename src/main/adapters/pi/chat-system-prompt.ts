import {
  type ExtensionAPI,
  type ExtensionFactory,
  getDocsPath,
  getExamplesPath,
  getReadmePath,
  type NormalizedBuildSystemPromptOptions,
} from '@earendil-works/pi-coding-agent'

/** What a Run needs to know to give its agent a Chat's instructions (ADR 0076). */
export interface PiChatPromptOptions {
  /** The Chat folder the agent works in. */
  readonly folderPath: string
  /** The user's **Chat instructions** from Settings; blank adds nothing. */
  readonly instructions?: string
}

/** OpenWaggle's opening for the general assistant in a Chat, as agreed for ADR 0076. */
export function chatOpening(folderPath: string) {
  return `You are an assistant in OpenWaggle, a desktop app, working on the user's own
computer. Help with whatever they ask: questions, writing, research, files,
running programs, and code.

- This is a chat with no project. Its folder is ${folderPath}. Put files you make
  there unless the user names another place.
- Files the user attaches are copied into that folder.
- You can read and change files anywhere on this computer and run programs.
  Say what you changed outside the chat's folder.
- Ask before you delete or overwrite anything outside the chat's folder.
- The user may not be a developer. Answer in plain language, and show
  commands or code only when they help.
- Be concise.`
}

/** Where a user's own `SYSTEM.md` replaced the Chat opening, the agent still learns its folder. */
export function chatFolderNote(folderPath: string) {
  return `This is a chat with no project. Its folder is ${folderPath}.`
}

/** A prompt section as Pi renders one. */
function section(name: string, text: string) {
  return `<${name}>\n${text}\n</${name}>`
}

/*
 * Pi writes its `tools`, `rules` and `docs` sections only after its own opening: a `customPrompt`
 * replaces the opening and drops all three (`buildSystemPromptSections` in Pi 1.7.0's
 * `core/system-prompt.js`, which Pi does not export). The functions below write them as Pi does;
 * `chat-system-prompt.integration.test.ts` compares a Chat's prompt with a project Session's, so
 * a Pi upgrade that changes them fails there.
 */

function piToolList(declaredTools: readonly string[], toolSnippets: Record<string, string>) {
  const visible = declaredTools.filter((name) => Boolean(toolSnippets[name]))
  const tools =
    visible.length > 0
      ? visible.map((name) => `- ${name}: ${toolSnippets[name] ?? ''}`).join('\n')
      : '(none)'
  return `${tools}\n\nAdditional tools may be available.`
}

function fileOperationRule(declaredTools: readonly string[]) {
  const hasBash = declaredTools.includes('bash')
  const hasPowerShell = declaredTools.includes('powershell')
  const hasSearchTool = ['grep', 'find', 'ls'].some((name) => declaredTools.includes(name))
  if ((!hasBash && !hasPowerShell) || hasSearchTool) return []
  if (hasBash && hasPowerShell) {
    return ['Use bash or PowerShell for file operations like listing, searching, and finding files']
  }
  return hasPowerShell
    ? ['Use PowerShell for file operations like listing, searching, and finding files']
    : ['Use bash for file operations like ls, rg, find']
}

function piRules(
  declaredTools: readonly string[],
  toolGuidelines: Record<string, string[]>,
  promptGuidelines: readonly string[],
) {
  const rules = [
    ...fileOperationRule(declaredTools),
    ...declaredTools.flatMap((name) => toolGuidelines[name] ?? []),
    ...promptGuidelines,
    'Be concise in your responses',
    'Show file paths clearly when working with files',
  ]
    .map((rule) => rule.trim())
    .filter((rule) => rule.length > 0)
  return [...new Set(rules)].map((rule) => `- ${rule}`).join('\n')
}

function piDocs() {
  return `Pi documentation (read only when the user asks about the harness itself, its SDK, extensions, themes, skills, or TUI):
- Main documentation: ${getReadmePath()}
- Additional docs: ${getDocsPath()}
- Examples: ${getExamplesPath()} (extensions, custom tools, SDK)
- When reading pi docs or examples, resolve docs/... under Additional docs and examples/... under Examples, not the current working directory
- When asked about: extensions (docs/extensions.md, examples/extensions/), themes (docs/themes.md), skills (docs/skills.md), prompt templates (docs/prompt-templates.md), TUI components (docs/tui.md), keybindings (docs/keybindings.md), SDK integrations (docs/sdk.md), custom providers (docs/custom-provider.md), adding models (docs/models.md), packages (docs/packages.md), environment variables (docs/environment-variables.md), MCP servers (docs/mcp.md), codemode scripts and non-LLM models such as classifiers and image models (docs/codemode.md)
- Before implementing harness changes, read the relevant docs and examples in full, following related cross-references.`
}

/**
 * Takes out the `tools`, `rules` and `docs` Pi would write after its own opening, rendered as Pi
 * renders them. An extension that replaced one in place (OpenWaggle's docs tool replaces `docs`)
 * keeps its text. The tools are the live loadout, which an earlier handler may have narrowed.
 */
function takePiSectionsAfterOpening(pi: ExtensionAPI, options: NormalizedBuildSystemPromptOptions) {
  const hiddenTools = new Set(options.hiddenTools)
  const declaredTools = pi.getActiveTools().filter((name) => !hiddenTools.has(name))
  const { tools, rules, docs, ...rest } = options.sections
  options.sections = rest
  return [
    section('tools', tools ?? piToolList(declaredTools, options.toolSnippets)),
    section(
      'rules',
      rules ?? piRules(declaredTools, options.toolGuidelines, options.promptGuidelines),
    ),
    section('docs', docs ?? piDocs()),
  ]
}

/**
 * Gives the agent in a Chat OpenWaggle's opening in place of Pi's coding one (ADR 0076). The
 * opening, the Chat instructions, then the `tools`, `rules` and `docs` Pi stops writing once its
 * opening is replaced, all in Pi's opening section so the prompt keeps Pi's order. A user's own
 * `SYSTEM.md` replaces the Chat opening as it replaces Pi's, and Pi then writes none of the
 * three; the agent is still told the Chat folder, and the Chat instructions still follow.
 *
 * It must be the Run's last extension, so it reads the prompt options and the tool loadout every
 * other one has finished with. Pi rebuilds each turn from the options this leaves, so the three
 * sections hold for the whole Run: a tool activated mid-Run is listed from the next Run.
 */
export function createChatSystemPromptExtension(chat: PiChatPromptOptions) {
  const instructions = chat.instructions?.trim()
  const additions = instructions ? [section('chat_instructions', instructions)] : []
  const factory: ExtensionFactory = (pi) => {
    pi.on('before_agent_start', (event) => {
      const options = event.systemPromptOptions
      const userOpening = options.customPrompt
      options.customPrompt = userOpening
        ? [userOpening, chatFolderNote(chat.folderPath), ...additions].join('\n\n')
        : [
            chatOpening(chat.folderPath),
            ...additions,
            ...takePiSectionsAfterOpening(pi, options),
          ].join('\n\n')
      return undefined
    })
  }
  return factory
}
