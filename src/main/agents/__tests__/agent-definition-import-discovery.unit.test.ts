import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { authorizeAgentDefinitionUiCommand } from '../../application/agent-definition-ui-authority'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { discoverAgentDefinitionImports } from '../agent-definition-import-discovery'
import { executeAgentDefinitionManagement } from '../agent-definition-management'

const CATALOG = { models: [], tools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'] }

function agent(name: string, extra = '') {
  return `---\nname: ${name}\ndescription: The ${name} role\n${extra}---\nDo the ${name} work.\n`
}

async function write(root: string, relative: string, content: string) {
  const filePath = path.join(root, ...relative.split('/'))
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, content, 'utf8')
  return filePath
}

/** A home folder with each tool's user layout, and a project with some project layouts. */
async function fixture() {
  const root = await fs.realpath(await temporaryTestDirectory('openwaggle-agent-discovery-'))
  const userHome = path.join(root, 'home')
  const projectPath = path.join(root, 'project')
  await write(userHome, '.claude/agents/reviewer.md', agent('reviewer', 'tools: Read, Grep\n'))
  await write(userHome, '.claude/agents/team/planner.md', agent('planner'))
  await write(userHome, '.claude/agents/notes.txt', 'not an agent')
  await write(userHome, '.claude/agents/.draft.md', agent('draft'))
  await write(
    userHome,
    '.codex/agents/explorer.toml',
    'name = "explorer"\ndescription = "Explores"\ndeveloper_instructions = "Explore."\n',
  )
  await write(userHome, '.cursor/agents/verifier.md', agent('verifier', 'readonly: true\n'))
  await write(userHome, '.gemini/agents/auditor.md', agent('auditor', 'kind: local\n'))
  await write(userHome, '.copilot/agents/coder.agent.md', agent('coder', 'tools: ["read"]\n'))
  await write(userHome, '.config/opencode/agents/docs.md', agent('docs', 'mode: subagent\n'))
  await write(projectPath, '.github/agents/pr.agent.md', agent('pr'))
  await write(projectPath, '.opencode/agent/legacy.md', agent('legacy'))
  return { root, userHome, projectPath }
}

function found(discovery: Awaited<ReturnType<typeof discoverAgentDefinitionImports>>) {
  return discovery.plans.map((plan) => [plan.sourceTool, plan.document?.name, plan.targetScope])
}

describe('discovering other tools’ Agent definitions', () => {
  it('plans every tool’s user folder for the user scope with no project', async () => {
    const { userHome } = await fixture()
    const discovery = await discoverAgentDefinitionImports({
      userHome,
      targetScope: 'user',
      now: 1,
      semanticCatalog: CATALOG,
    })
    expect(found(discovery)).toEqual([
      ['claude-code', 'reviewer', 'user'],
      ['claude-code', 'planner', 'user'],
      ['codex', 'explorer', 'user'],
      ['cursor', 'verifier', 'user'],
      ['gemini-cli', 'auditor', 'user'],
      ['github-copilot', 'coder', 'user'],
      ['opencode', 'docs', 'user'],
    ])
    expect(discovery).toMatchObject({ errors: [], truncated: false })
    expect(discovery.plans.map((plan) => [plan.document?.name, plan.needsReview])).toEqual([
      ['reviewer', false],
      ['planner', false],
      ['explorer', false],
      // Read-only drops read-only shell commands.
      ['verifier', true],
      ['auditor', false],
      ['coder', false],
      ['docs', false],
    ])
    expect(discovery.plans[0]?.destinationPath).toBe(
      path.join(userHome, '.openwaggle', 'agents', 'reviewer.md'),
    )
  })

  it('adds the project’s folders when a project is given', async () => {
    const { userHome, projectPath } = await fixture()
    const discovery = await discoverAgentDefinitionImports({
      userHome,
      projectPath,
      targetScope: 'project',
      now: 1,
    })
    expect(found(discovery).slice(-2)).toEqual([
      ['github-copilot', 'pr', 'project'],
      ['opencode', 'legacy', 'project'],
    ])
  })

  it('reports a bad file and a link out of its folder, and keeps scanning', async () => {
    if (process.platform === 'win32') return
    const { root, userHome } = await fixture()
    const broken = await write(
      userHome,
      '.claude/agents/broken.md',
      '---\nname: [unclosed\n---\nx\n',
    )
    const secret = await write(root, 'secret.md', agent('secret'))
    const escape = path.join(userHome, '.claude', 'agents', 'escape.md')
    await fs.symlink(secret, escape)
    // A link to a file inside the folder is read once, as the file it points to.
    await fs.symlink(
      path.join(userHome, '.claude', 'agents', 'reviewer.md'),
      path.join(userHome, '.claude', 'agents', 'alias.md'),
    )
    const discovery = await discoverAgentDefinitionImports({
      userHome,
      targetScope: 'user',
      now: 1,
    })
    // The scan reports the link before planning reports the file it could not read.
    expect(discovery.errors).toEqual([
      expect.objectContaining({ sourcePath: escape, message: expect.stringContaining('outside') }),
      expect.objectContaining({ sourcePath: broken, sourceTool: 'claude-code' }),
    ])
    expect(found(discovery)).toHaveLength(7)
  })

  it('stops at its file and depth limits and says so', async () => {
    const { userHome } = await fixture()
    const shallow = await discoverAgentDefinitionImports({
      userHome,
      targetScope: 'user',
      now: 1,
      limits: { maxFiles: 200, maxEntriesPerFolder: 1_000, maxDepth: 1 },
    })
    expect(found(shallow).map(([, name]) => name)).not.toContain('planner')
    const capped = await discoverAgentDefinitionImports({
      userHome,
      targetScope: 'user',
      now: 1,
      limits: { maxFiles: 2, maxEntriesPerFolder: 1_000, maxDepth: 3 },
    })
    expect(capped.plans).toHaveLength(2)
    expect(capped.truncated).toBe(true)
  })

  it('keeps the first files of a walk through the sorted folders, whatever finishes first', async () => {
    const { userHome } = await fixture()
    await write(userHome, '.claude/agents/a-team/zed.md', agent('zed'))
    const capped = await discoverAgentDefinitionImports({
      userHome,
      targetScope: 'user',
      now: 1,
      limits: { maxFiles: 3, maxEntriesPerFolder: 1_000, maxDepth: 3 },
    })
    expect(found(capped).map(([, name]) => name)).toEqual(['zed', 'reviewer', 'planner'])
  })

  it('marks a second file with the same name for review', async () => {
    const { userHome } = await fixture()
    await write(userHome, '.gemini/agents/reviewer.md', agent('reviewer'))
    const discovery = await discoverAgentDefinitionImports({
      userHome,
      targetScope: 'user',
      now: 1,
    })
    const reviewers = discovery.plans.filter((plan) => plan.document?.name === 'reviewer')
    expect(reviewers.map((plan) => plan.needsReview)).toEqual([false, true])
    expect(reviewers[1]?.reviewReasons).toContain(
      'Another file found here has the same name; import only one of them.',
    )
  })

  it('imports a found file into the user scope with no project, and nothing it did not find', async () => {
    const { root, userHome } = await fixture()
    const [plan] = (await discoverAgentDefinitionImports({ userHome, targetScope: 'user', now: 1 }))
      .plans
    if (!plan) throw new Error('Expected a plan.')
    const command = {
      operation: 'import-apply',
      sourcePath: plan.sourcePath,
      sourceTool: plan.sourceTool,
      targetScope: 'user',
      expectedSourceDigest: plan.sourceDigest,
    } as const
    const authorized = await authorizeAgentDefinitionUiCommand({
      senderId: 1,
      command,
      selectedSourcePaths: [],
      knownProjectPaths: [],
      userHome,
    })
    const applied = await executeAgentDefinitionManagement(authorized, { userHome, now: 2 })
    expect(applied).toMatchObject({ operation: 'import-apply', scope: 'user' })
    await expect(fs.readFile(plan.destinationPath, 'utf8')).resolves.toContain('tools:')

    const outside = await write(root, 'elsewhere/agent.md', agent('elsewhere'))
    await expect(
      authorizeAgentDefinitionUiCommand({
        senderId: 1,
        command: { ...command, sourcePath: outside },
        selectedSourcePaths: [],
        knownProjectPaths: [],
        userHome,
      }),
    ).rejects.toThrow('Select this Agent definition source')
    await expect(
      authorizeAgentDefinitionUiCommand({
        senderId: 1,
        command: { ...command, targetScope: 'project' },
        knownProjectPaths: [],
        userHome,
      }),
    ).rejects.toThrow()
  })
})
