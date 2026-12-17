import {
  AGENT_AUTHORIZATION_MODE_LABELS,
  type AgentAuthorizationMode,
} from '@shared/types/agent-authorization'
import type { AgentDefinitionImportSource } from '@shared/types/agent-definition'
import type { ReactNode } from 'react'
import { MCP_IMPORT_SOURCE_LABELS } from '@/features/settings/components'
import { agentName, type useFirstRunSetup } from '../hooks/useFirstRunSetup'

type FirstRunSetup = ReturnType<typeof useFirstRunSetup>

const GROUP_HEADING_CLASS = 'text-xs font-medium text-text-secondary'
const GROUP_LIST_CLASS = 'overflow-hidden rounded-md border border-border bg-bg'
const ROW_CLASS =
  'flex min-h-11 cursor-pointer items-start gap-2.5 border-b border-border px-3 py-2 text-sm last:border-b-0 hover:bg-bg-hover'

const APPROVAL_CHOICES: readonly { mode: AgentAuthorizationMode; description: string }[] = [
  {
    mode: 'ask-for-approval',
    description:
      'The agent asks you first, for example before running a project action or an MCP tool.',
  },
  { mode: 'yolo', description: 'Those actions run without asking.' },
]

/** The tools whose files Bring your setup reads, in the words of an empty page. */
const SOURCE_NAMES = new Intl.ListFormat('en', { type: 'disjunction' }).format(
  Object.values(MCP_IMPORT_SOURCE_LABELS),
)

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className={GROUP_HEADING_CLASS}>{title}</h3>
      {children}
    </div>
  )
}

function McpServers({ setup }: { readonly setup: FirstRunSetup }) {
  return (
    <Group title="MCP servers">
      <ul className={GROUP_LIST_CLASS}>
        {setup.servers.map((server) => (
          <li key={server.fingerprint}>
            <label className={ROW_CLASS}>
              <input
                type="checkbox"
                checked={setup.isServerChecked(server.fingerprint)}
                onChange={() => setup.toggleServer(server.fingerprint)}
                className="mt-1 accent-accent"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-text-primary">
                  {server.targetName}
                  {server.status === 'name-taken' ? (
                    <span className="text-xs text-text-tertiary">
                      {' '}
                      (renamed: {server.name} is taken)
                    </span>
                  ) : null}
                </span>
                <span
                  className="truncate font-mono text-xs text-text-tertiary"
                  title={server.target}
                >
                  {server.target}
                </span>
              </span>
              <span className="shrink-0 rounded-full border border-border px-1.5 text-xs text-text-tertiary">
                {MCP_IMPORT_SOURCE_LABELS[server.source]}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-text-tertiary">
        An MCP server runs its command on this computer, so uncheck any you do not trust.
      </p>
    </Group>
  )
}

/** The tools agent definitions are imported from, as the page names them. */
const AGENT_SOURCE_LABELS: Readonly<Record<AgentDefinitionImportSource, string>> = {
  openwaggle: 'OpenWaggle',
  codex: 'Codex',
  'claude-code': MCP_IMPORT_SOURCE_LABELS['claude-code'],
  cursor: 'Cursor',
  'gemini-cli': 'Gemini CLI',
  'github-copilot': 'GitHub Copilot',
  opencode: 'OpenCode',
}

function AgentDefinitions({ setup }: { readonly setup: FirstRunSetup }) {
  return (
    <Group title="Agent definitions">
      <ul className={GROUP_LIST_CLASS}>
        {setup.agents.map((plan) => (
          <li key={plan.sourcePath}>
            <label className={ROW_CLASS}>
              <input
                type="checkbox"
                checked={setup.isAgentChecked(plan)}
                onChange={() => setup.toggleAgent(plan)}
                className="mt-1 accent-accent"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-text-primary">{agentName(plan)}</span>
                {plan.document?.description ? (
                  <span className="truncate text-xs text-text-tertiary">
                    {plan.document.description}
                  </span>
                ) : null}
                {plan.needsReview ? (
                  <span className="text-xs text-warning">
                    Needs review: {plan.reviewReasons.join(' ')}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 rounded-full border border-border px-1.5 text-xs text-text-tertiary">
                {AGENT_SOURCE_LABELS[plan.sourceTool]}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-text-tertiary">
        Agents are translated to OpenWaggle's format and installed for every project. One that needs
        review starts unchecked; you can edit it later in Settings › Agents.
      </p>
    </Group>
  )
}

function ApprovalMode({ setup }: { readonly setup: FirstRunSetup }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className={`${GROUP_HEADING_CLASS} mb-1.5`}>
        When an agent wants to take a protected action
      </legend>
      <div className={GROUP_LIST_CLASS}>
        {APPROVAL_CHOICES.map((choice) => (
          <label
            key={choice.mode}
            className="grid cursor-pointer grid-cols-[auto_1fr] items-start gap-x-2.5 border-b border-border px-3 py-2 text-sm text-text-primary last:border-b-0 hover:bg-bg-hover"
          >
            <input
              type="radio"
              name="first-run-approval-mode"
              checked={setup.authorizationMode === choice.mode}
              onChange={() => setup.setAuthorizationMode(choice.mode)}
              className="mt-1 accent-accent"
            />
            {AGENT_AUTHORIZATION_MODE_LABELS[choice.mode]}
            <span className="col-start-2 text-xs text-text-tertiary">{choice.description}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * Page 3 of the first-run dialog: what the person already set up in other tools, every item
 * checked until unchecked and imported by **Next**, and the approval mode new Sessions start with.
 */
export function FirstRunSetupPage({ setup }: { readonly setup: FirstRunSetup }) {
  const found = setup.servers.length > 0 || setup.agents.length > 0
  return (
    <div className="flex flex-col gap-4">
      {setup.loading ? (
        <p className="text-xs text-text-tertiary">Looking for your setup in other tools…</p>
      ) : found ? (
        <>
          {setup.servers.length > 0 ? <McpServers setup={setup} /> : null}
          {setup.agents.length > 0 ? <AgentDefinitions setup={setup} /> : null}
        </>
      ) : (
        <p className="text-xs text-text-tertiary">
          Nothing to bring: no MCP servers or agents in {SOURCE_NAMES}.
        </p>
      )}
      <ApprovalMode setup={setup} />
      {setup.failure ? (
        <p role="alert" className="text-xs text-error-text">
          {setup.failure}
        </p>
      ) : null}
    </div>
  )
}
