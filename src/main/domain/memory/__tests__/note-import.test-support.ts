/**
 * Memory files as Hermes Agent and OpenClaw write them (#622 slice 16), for the import tests.
 * Hermes joins entries with `\n§\n` (`ENTRY_DELIMITER` in hermes-agent's
 * `tools/memory_tool_store.py`); OpenClaw keeps plain Markdown (its `USER.md` template, then the
 * user's directives).
 */

export const HERMES_MEMORY = [
  "User's project is a Rust web service at ~/code/myapi using Axum + SQLx",
  'This machine runs Ubuntu 22.04, has Docker and Podman installed',
  'Deploy steps for staging:\n1. cargo build --release\n2. scp target/release/api staging:/srv/api\n3. systemctl restart api',
].join('\n§\n')

export const HERMES_USER = [
  'Name: Sam, a backend engineer in Lisbon',
  'Prefers answers in British English',
  'Staging deploy token is ghp_abcdefghijklmnopqrstuvwxyz0123456789, rotated monthly',
].join('\n§\n')

/** The block Hermes renders into its prompt, as it looks when pasted back into the file. */
export const HERMES_RENDERED_BLOCK = `${'═'.repeat(46)}
MEMORY (your personal notes) [67% — 1,474/2,200 chars]
${'═'.repeat(46)}
Prefers tabs over spaces
§
Uses fish as the login shell`

export const OPENCLAW_MEMORY = `# MEMORY.md - Long-term memory

## Decisions
- Home server runs Proxmox; VMs are named after birds.
- Use \`pnpm\` in the jotter repo, never npm.
  The lockfile breaks otherwise.

## People
Alex is Sam's cofounder and handles billing questions.
Ask Alex before changing invoices.

---
`

export const OPENCLAW_USER = `# USER.md - User Model

Stable preferences and profile facts, one directive per line, each starting with \`Always\`, \`Never\`, or \`Prefer\`.

## Directives

- Always answer in English, even when the question is in Portuguese.
- Prefer short answers with code first.
- Never schedule meetings before 10:00 Lisbon time.
`
