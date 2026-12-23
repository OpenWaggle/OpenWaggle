import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AgentDefinitionImportSource } from '@shared/types/agent-definition'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mapImportedModel } from '../../../agents/agent-definition-import-model'
import { loadPiUserAgentDefinitionModels } from '../agent-definition-model-resolver'

/**
 * A contract test against the Pi build in the lockfile (1.11.0): another tool's model names
 * resolve through Pi's own model matching, so a Pi upgrade that changes the answers fails here.
 */
let signedOut: Awaited<ReturnType<typeof loadPiUserAgentDefinitionModels>>
let signedIntoOpenRouter: Awaited<ReturnType<typeof loadPiUserAgentDefinitionModels>>
const agentDirs: string[] = []

async function piAgentDir(auth?: string) {
  const directory = await mkdtemp(path.join(tmpdir(), 'openwaggle-agent-model-'))
  agentDirs.push(directory)
  if (auth) await writeFile(path.join(directory, 'auth.json'), auth, { mode: 0o600 })
  return directory
}

beforeAll(async () => {
  signedOut = await loadPiUserAgentDefinitionModels(await piAgentDir())
  signedIntoOpenRouter = await loadPiUserAgentDefinitionModels(
    await piAgentDir(JSON.stringify({ openrouter: { type: 'api_key', key: 'sk-or-test' } })),
  )
})

afterAll(async () => {
  await Promise.all(agentDirs.map((directory) => rm(directory, { recursive: true, force: true })))
})

function map(
  sourceTool: AgentDefinitionImportSource,
  value: string,
  catalog: typeof signedOut = signedOut,
) {
  return mapImportedModel({ sourceTool, sourceField: 'model', value, ...catalog })
}

describe('an imported model name, resolved by Pi', () => {
  it.each([
    ['claude-code', 'sonnet', 'anthropic/claude-sonnet-5-6'],
    ['claude-code', 'opus', 'anthropic/claude-opus-5-6'],
    ['claude-code', 'haiku', 'anthropic/claude-haiku-5-5'],
    ['claude-code', 'claude-sonnet-4-6', 'anthropic/claude-sonnet-4-6'],
    ['codex', 'gpt-6.2-sol', 'openai-codex/gpt-6.2-sol'],
    ['gemini-cli', 'gemini-3-flash-preview', 'google/gemini-3-flash-preview'],
    ['opencode', 'anthropic/claude-sonnet-5-5', 'anthropic/claude-sonnet-5-5'],
  ] as const)('%s %s -> %s', (sourceTool, value, model) => {
    expect(map(sourceTool, value)).toMatchObject({
      model,
      field: {
        sourceField: 'model',
        targetField: 'model',
        disposition: 'mapped',
        mappedValue: model,
      },
    })
  })

  it('takes a reasoning level from an OpenCode #variant', () => {
    expect(map('opencode', 'anthropic/claude-sonnet-5-5#high')).toMatchObject({
      model: 'anthropic/claude-sonnet-5-5',
      variantReasoning: 'high',
    })
  })

  it('prefers a provider the person signed in to over the tool’s own unsigned one', () => {
    expect(map('claude-code', 'sonnet', signedIntoOpenRouter).model).toMatch(/^openrouter\//)
  })

  it.each([['claude-code'], ['cursor']] as const)(
    '%s inherit leaves the model out, mapped, so the Session’s model is used',
    (sourceTool) => {
      const mapping = map(sourceTool, 'inherit')
      expect(mapping.model).toBeUndefined()
      expect(mapping.field).toMatchObject({ disposition: 'mapped', sourceValue: 'inherit' })
      expect(mapping.field).not.toHaveProperty('targetField')
    },
  )

  it.each([
    // Cursor's own model.
    ['cursor', 'composer-2.5[fast=false]', 'not found'],
    // Several providers serve it and none is signed in.
    ['cursor', 'claude-sonnet-4-6', 'ambiguous'],
  ] as const)('%s %s is left out and dropped with Pi’s reason', (sourceTool, value, reason) => {
    const mapping = map(sourceTool, value)
    expect(mapping.model).toBeUndefined()
    expect(mapping.field).toMatchObject({ disposition: 'dropped', sourceValue: value })
    expect(mapping.field.detail).toContain(reason)
  })
})
