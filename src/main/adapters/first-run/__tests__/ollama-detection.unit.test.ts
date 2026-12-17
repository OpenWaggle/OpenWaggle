import { describe, expect, it, vi } from 'vitest'
import { detectOllama, ollamaModelNames } from '../ollama-detection'

function answering(body: unknown, status = 200) {
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })))
}

describe('detectOllama', () => {
  it('asks the default port for its pulled models and keeps only their names', async () => {
    const fetchImpl = answering({
      models: [
        { name: 'qwen2.5-coder:7b', size: 1 },
        { model: 'llama3.2:3b' },
        { name: 'qwen2.5-coder:7b' },
      ],
    })

    await expect(detectOllama(fetchImpl)).resolves.toEqual({
      running: true,
      models: ['qwen2.5-coder:7b', 'llama3.2:3b'],
    })
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:11434/api/tags', expect.anything())
  })

  it.each([
    ['a refused connection', vi.fn(() => Promise.reject(new Error('ECONNREFUSED')))],
    ['an error status', answering({ models: [] }, 500)],
    ['another server on the port', answering({ hello: 'world' })],
  ])('reports no Ollama for %s', async (_case, fetchImpl) => {
    await expect(detectOllama(fetchImpl)).resolves.toEqual({ running: false, models: [] })
  })
})

describe('ollamaModelNames', () => {
  it('leaves out models Ollama says cannot chat, such as embedding models', () => {
    expect(
      ollamaModelNames({
        models: [
          { name: 'nomic-embed-text:latest', capabilities: ['embedding'] },
          { name: 'qwen3:8b', capabilities: ['completion', 'tools', 'thinking'] },
          { name: 'from-an-older-ollama' },
        ],
      }),
    ).toEqual(['qwen3:8b', 'from-an-older-ollama'])
  })

  it('drops entries that are not model names', () => {
    expect(
      ollamaModelNames({ models: [null, { name: '  ' }, { name: 7 }, { name: 'phi4' }] }),
    ).toEqual(['phi4'])
  })
})
