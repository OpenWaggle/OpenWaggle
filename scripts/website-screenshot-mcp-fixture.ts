import fs from 'node:fs/promises'
import path from 'node:path'

/** Folder under the scratch HOME holding the fixture servers; `cwd` in the config names it. */
const FIXTURE_FOLDER = 'mcp-fixtures'
export const MCP_CONNECTED_SERVER = 'release-notes'
export const MCP_FAILING_SERVER = 'issue-tracker'
export const MCP_SECRET_SERVER = 'deploy-status'
const MCP_MISSING_SECRET = 'DEPLOY_STATUS_AUTHORIZATION'
const JSON_INDENT = 2

/**
 * The fixture servers: TypeScript files written without type syntax, installed as is under the
 * `.mjs` names the config starts (tests/fixtures/website-screenshot-mcp). One answers as a complete
 * stdio MCP server; the other fails to start, as a misconfigured one does.
 */
const FIXTURE_SERVERS = path.join(import.meta.dirname, '../tests/fixtures/website-screenshot-mcp')

/**
 * OpenWaggle's global MCP file in the scratch HOME: a local server that connects, one that
 * fails, and a remote one whose Authorization header reads a vault secret nobody saved.
 */
export async function writeMcpFixture(homeDir: string) {
  const folder = path.join(homeDir, FIXTURE_FOLDER)
  await fs.mkdir(folder, { recursive: true })
  await fs.copyFile(
    path.join(FIXTURE_SERVERS, 'release-notes-server.ts'),
    path.join(folder, 'release-notes-mcp.mjs'),
  )
  await fs.copyFile(
    path.join(FIXTURE_SERVERS, 'issue-tracker-server.ts'),
    path.join(folder, 'issue-tracker-mcp.mjs'),
  )
  const config = {
    mcpServers: {
      [MCP_CONNECTED_SERVER]: {
        command: 'node',
        args: ['release-notes-mcp.mjs'],
        cwd: `~/${FIXTURE_FOLDER}`,
        description: "Read and draft the project's release notes",
      },
      [MCP_FAILING_SERVER]: {
        command: 'node',
        args: ['issue-tracker-mcp.mjs'],
        cwd: `~/${FIXTURE_FOLDER}`,
      },
      [MCP_SECRET_SERVER]: {
        url: 'https://deploy.example.com/mcp',
        headers: { Authorization: { secret: MCP_MISSING_SECRET } },
      },
    },
  }
  const openWaggleDir = path.join(homeDir, '.openwaggle')
  await fs.mkdir(openWaggleDir, { recursive: true })
  await fs.writeFile(
    path.join(openWaggleDir, 'mcp.json'),
    `${JSON.stringify(config, null, JSON_INDENT)}\n`,
    'utf8',
  )
}

/**
 * Takes the fixture's file away once an MCP capture is done. Every Run reads the global MCP file,
 * so with a failing server and a missing secret left in it each later capture's conversation
 * began with a "MCP servers need attention" warning and its toast.
 */
export async function removeMcpFixture(homeDir: string) {
  await fs.rm(path.join(homeDir, '.openwaggle', 'mcp.json'), { force: true })
}
