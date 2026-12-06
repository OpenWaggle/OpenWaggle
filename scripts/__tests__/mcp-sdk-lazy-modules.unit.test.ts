import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../../src/main/adapters/mcp/sdk/mcp-client-sdk-module-file'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../../src/main/mcp-server-sdk/mcp-server-sdk-module-file'
import { MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'
import { MCP_CLIENT_SDK_LAZY_MODULE, MCP_SDK_LAZY_MODULES } from '../vite/mcp-sdk-lazy-modules'

function manifestOf(root: string) {
  const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  return manifest
}

const clientManifest = realpathSync(
  path.resolve('node_modules/@modelcontextprotocol/client/package.json'),
)

describe('the MCP SDK lazy modules', () => {
  it('are main lazy modules, each emitted to the file its loader requires', () => {
    expect(MCP_SDK_LAZY_MODULES.map((module) => module.fileName)).toEqual([
      MCP_SERVER_SDK_MODULE_FILE_NAME,
      MCP_CLIENT_SDK_MODULE_FILE_NAME,
    ])
    expect(MAIN_LAZY_MODULES).toEqual(expect.arrayContaining([...MCP_SDK_LAZY_MODULES]))
  })

  // The loader reads the legacy SSE transport by name, which only the package's own entry exports
  // without source naming the deprecated class. An SDK upgrade that moves the entry fails here.
  it('builds mcp-client-sdk-module.js from the file the client package exports to an ESM import', () => {
    const root = path.dirname(path.dirname(MCP_CLIENT_SDK_LAZY_MODULE.entry))

    expect(root).toBe(path.dirname(clientManifest))
    expect(manifestOf(root)).toMatchObject({
      name: '@modelcontextprotocol/client',
      exports: {
        '.': { import: { default: `./${path.relative(root, MCP_CLIENT_SDK_LAZY_MODULE.entry)}` } },
      },
    })
  })

  // zod, jose and the protocol package come only with the SDKs, so none of them stays in the main
  // bundle; cross-spawn, which the client imports too, comes with Pi as well.
  it('own the SDKs and every package only they bring', () => {
    expect(MCP_SDK_LAZY_MODULES.flatMap((module) => module.owns).toSorted()).toEqual([
      '@hono/node-server',
      '@modelcontextprotocol/client',
      '@modelcontextprotocol/core',
      '@modelcontextprotocol/node',
      '@modelcontextprotocol/server',
      'eventsource',
      'eventsource-parser',
      'hono',
      'jose',
      'pkce-challenge',
      'zod',
    ])
  })
})
