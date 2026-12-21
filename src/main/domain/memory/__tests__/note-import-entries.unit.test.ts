import { describe, expect, it } from 'vitest'
import { hermesMemoryEntries, markdownNoteEntries } from '../note-import-entries'
import {
  HERMES_MEMORY,
  HERMES_RENDERED_BLOCK,
  HERMES_USER,
  OPENCLAW_MEMORY,
  OPENCLAW_USER,
} from './note-import.test-support'

describe('hermesMemoryEntries', () => {
  it('splits a Hermes file on § and keeps a multiline entry whole', () => {
    expect(hermesMemoryEntries(HERMES_MEMORY)).toEqual([
      { body: "User's project is a Rust web service at ~/code/myapi using Axum + SQLx" },
      { body: 'This machine runs Ubuntu 22.04, has Docker and Podman installed' },
      {
        body: 'Deploy steps for staging:\n1. cargo build --release\n2. scp target/release/api staging:/srv/api\n3. systemctl restart api',
      },
    ])
    expect(hermesMemoryEntries(HERMES_USER)).toHaveLength(3)
  })

  it('leaves out the header and usage lines Hermes renders into its prompt', () => {
    expect(hermesMemoryEntries(HERMES_RENDERED_BLOCK)).toEqual([
      { body: 'Prefers tabs over spaces' },
      { body: 'Uses fish as the login shell' },
    ])
  })

  it.each([
    ['a byte order mark', '\uFEFFOne\n§\nTwo', ['One', 'Two']],
    ['empty entries and padding', '\n§\n  One  \n\n§\n\n§\nTwo\n', ['One', 'Two']],
    ['a § inside an entry', 'Costs 5 § per month\n§\nTwo', ['Costs 5 § per month', 'Two']],
    ['Windows line ends', 'One\r\n§\r\nTwo', ['One', 'Two']],
    ['an empty file', '', []],
  ])('handles %s', (_case, raw, bodies) => {
    expect(hermesMemoryEntries(raw).map((entry) => entry.body)).toEqual(bodies)
  })
})

describe('markdownNoteEntries', () => {
  it('splits OpenClaw MEMORY.md by top-level bullets and paragraphs, under their heading', () => {
    expect(markdownNoteEntries(OPENCLAW_MEMORY)).toEqual([
      { body: 'Home server runs Proxmox; VMs are named after birds.', section: 'Decisions' },
      {
        body: 'Use `pnpm` in the jotter repo, never npm.\nThe lockfile breaks otherwise.',
        section: 'Decisions',
      },
      {
        body: "Alex is Sam's cofounder and handles billing questions.\nAsk Alex before changing invoices.",
        section: 'People',
      },
    ])
  })

  it('keeps the paragraph under the title as an entry of its own', () => {
    const entries = markdownNoteEntries(OPENCLAW_USER)
    expect(entries.map((entry) => entry.section)).toEqual([
      'USER.md - User Model',
      'Directives',
      'Directives',
      'Directives',
    ])
    expect(entries[1]).toEqual({
      body: 'Always answer in English, even when the question is in Portuguese.',
      section: 'Directives',
    })
  })

  it('drops frontmatter, comments, rules and empty bullets, and keeps nested bullets in their parent', () => {
    const raw = `---
title: Codex memory
tags: [memory]
---
<!-- written by hand -->
* Uses fish shell

1. Builds run with \`bun\`
   - never npm
   - never pnpm
2) Second numbered
-
***
+ Plus bullet
`
    expect(markdownNoteEntries(raw)).toEqual([
      { body: 'Uses fish shell' },
      { body: 'Builds run with `bun`\n- never npm\n- never pnpm' },
      { body: 'Second numbered' },
      { body: 'Plus bullet' },
    ])
  })

  it('keeps a fenced code block whole, blank lines included, and a bullet paragraph indented under it', () => {
    const raw = `- Restart the API with:

  systemctl restart api

\`\`\`sh
make build

make deploy
\`\`\`
`
    expect(markdownNoteEntries(raw)).toEqual([
      { body: 'Restart the API with:\n\nsystemctl restart api' },
      { body: '```sh\nmake build\n\nmake deploy\n```' },
    ])
  })
})
