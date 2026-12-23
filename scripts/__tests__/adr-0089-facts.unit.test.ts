import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { NODE_BUILTIN_OWNERS } from '../oxlint/rules/main-node-builtins.ts'
import { budget, budgetGrowths } from './adr-budget-facts.test-support.ts'

/** Facts ADR 0089 states about the code, checked against the code so they cannot drift. */
const ROOT = path.resolve(import.meta.dirname, '..', '..')
const ADR = readFileSync(
  path.join(
    ROOT,
    'docs/adr/0089-the-main-process-runs-on-effect-platform-services-and-picks-its-runtime-at-the-composition-root.md',
  ),
  'utf8',
)
/**
 * ADRs after 0089 that grow the same budgets, in order: a budget 0089 raised and a later ADR raised
 * again starts that ADR's growth from 0089's value, and the last growth is the budget's value.
 */
const LATER_ADRS = ['docs/adr/0090-the-session-host-runs-without-electron.md'].map((file) =>
  readFileSync(path.join(ROOT, file), 'utf8'),
)
/**
 * Budget changes after those ADRs that no ADR states, in order: moving packages into lazy modules
 * lowers the startup budgets and raises the lazy modules' one. A budget changed here starts from the
 * value the ADRs left it at, and the last change is the budget's value.
 */
const STARTUP_ENTRIES = ['gui', 'session-host', 'hive', 'run', 'mcp']
const LATER_CHANGES: readonly { name: string; from: number; to: number }[] = [
  // plist and JSZip move into lazy modules (scripts/vite/file-format-lazy-modules.ts).
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 10_223_616,
    to: 9_961_472,
  })),
  { name: 'main.startup.modules', from: 5_360, to: 5_264 },
  { name: 'main.lazy-modules.bytes', from: 10_747_904, to: 11_010_048 },
  // remark's Markdown parser and yauzl move into lazy modules (the same file).
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 9_961_472,
    to: 9_830_400,
  })),
  { name: 'main.startup.modules', from: 5_264, to: 5_200 },
  { name: 'main.lazy-modules.bytes', from: 11_010_048, to: 11_206_656 },
]
/**
 * ADRs that change the same budgets after those changes, in order: a budget one changes starts from
 * the value the changes left it at, and the last change is the budget's value.
 */
const ADRS_AFTER_CHANGES = [
  'docs/adr/0094-the-session-host-runs-a-headless-browser-it-downloads-once.md',
  'docs/adr/0096-extensions-are-installed-from-npm-git-a-zip-or-a-folder-and-trusted-by-installing.md',
  'docs/adr/0060-automatic-worktree-removal-counts-from-archive.md',
  'docs/adr/0097-memory-providers-register-through-the-extension-sdk-and-run-together.md',
  'docs/adr/0076-a-chat-is-a-session-with-no-project-and-no-sandbox.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/**
 * Budget changes after those ADRs that no ADR states, in order: each starts from where the ADRs
 * left it, and the last change is where the next ADR starts, else the budget's value now.
 */
const CHANGES_AFTER_ADRS: readonly { name: string; from: number; to: number }[] = [
  // Filtered background Host event subscribers and canonical resync (#692).
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 9_895_936,
    to: 9_961_472,
  })),
  { name: 'main.startup.modules', from: 5_232, to: 5_248 },
  // Host stall attribution, bounded outbound sends, and two-phase Session reads (#691).
  { name: 'main.startup.host-node.bytes', from: 9_502_720, to: 9_568_256 },
  // Move `ws` into its own lazy module and drop unused `xmlbuilder` from `plist-module.js`.
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 9_961_472,
    to: 9_895_936,
  })),
  { name: 'main.startup.modules', from: 5_248, to: 5_232 },
  { name: 'main.startup.package-modules', from: 1_936, to: 1_920 },
  { name: 'main.startup.host-node.bytes', from: 9_568_256, to: 9_502_720 },
  { name: 'main.startup.cli-node.bytes', from: 9_306_112, to: 9_240_576 },
]
/**
 * ADRs that change the same budgets after those post-ADR changes, in order: a budget one changes
 * starts from the value the changes left it at, and the last change is the budget's value now.
 */
const ADRS_AFTER_LATEST_CHANGES = [
  'docs/adr/0098-source-control-drivers-call-the-providers-api-and-the-cli-is-one-credential-source.md',
  'docs/adr/0095-a-standalone-linux-host-installs-from-a-verified-tarball.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/**
 * Budget changes after those ADRs that no ADR states, in order: each starts from where the ADRs
 * left it, and the last change is the budget's value now.
 */
const CHANGES_AFTER_LATEST_ADRS: readonly { name: string; from: number; to: number }[] = [
  // The December 2026 dependency batch: almost all of it Pi 1.11.0's own code in the main bundle.
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 9_961_472,
    to: 10_092_544,
  })),
  { name: 'main.startup.host-node.bytes', from: 9_568_256, to: 9_633_792 },
  { name: 'main.startup.cli-node.bytes', from: 9_306_112, to: 9_437_184 },
]
/** ADRs that change the budgets after the changes above: a budget one changes starts from there. */
const FINAL_ADRS = [
  'docs/adr/0100-parallel-waggle-is-a-host-owned-group-of-peer-root-sessions.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/** ADRs that change the budgets after the final ones: a budget one changes starts from there. */
const ADRS_AFTER_FINAL = [
  'docs/adr/0101-a-change-request-watch-wakes-an-idle-session-and-the-agents-pull-request-tools-write-under-its-access-mode.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/**
 * Budget changes after those ADRs, in order: each starts from where the ADRs left it, and the
 * last change is the budget's value now. A later note in ADR 0097 restates the #693 main bundle
 * changes in prose, which no test parses; these entries are their checked record.
 */
const CHANGES_AFTER_ADRS_AFTER_FINAL: readonly { name: string; from: number; to: number }[] = [
  // highlight.js's core and Pi's 21 eager languages move into the lazy languages module, and 26
  // small Memory and extension Host modules fold into their neighbours (#693, noted in ADR 0097).
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 10_158_080,
    to: 10_092_544,
  })),
  { name: 'main.startup.host-node.bytes', from: 9_764_864, to: 9_633_792 },
  { name: 'main.startup.cli-node.bytes', from: 9_437_184, to: 9_371_648 },
  { name: 'main.startup.modules', from: 5_328, to: 5_280 },
  { name: 'main.startup.package-modules', from: 1_920, to: 1_904 },
]
const SYNC_HOOKS = 'src/main/adapters/pi-sync-hooks/'

function syncHookFunctions() {
  const source = readFileSync(path.join(ROOT, SYNC_HOOKS, 'synchronous-files.ts'), 'utf8')
  return [...source.matchAll(/^export function (\w+)/gmu)].map((match) => match[1])
}

/** The ADR's allow-list entry for `owner`: its line and the indented lines under it. */
function adrEntry(owner: string) {
  const start = ADR.indexOf(`  - **\`${owner}\`**`)
  const next = ADR.indexOf('\n  - **', start + 1)
  return ADR.slice(start, next === -1 ? undefined : next)
}

/** The value a budget has after the ADRs after the final ones: where a change moves it from, else now. */
function valueAfterAdrsAfterFinal(name: string) {
  const now = budget(name)
  const change = CHANGES_AFTER_ADRS_AFTER_FINAL.find((candidate) => candidate.name === name)
  return change === undefined || now === null ? now : { value: change.from, quantum: now.quantum }
}

/** The value a budget has after the final ADRs: where an ADR after them grows it from, else after those. */
function valueAfterFinalAdrs(name: string) {
  const now = valueAfterAdrsAfterFinal(name)
  const [next] = ADRS_AFTER_FINAL.flatMap((adr) => budgetGrowths(adr).growths).filter(
    (growth) => growth.name === name,
  )
  return next === undefined || now === null ? now : { value: next.from, quantum: now.quantum }
}

/** The value a budget has before the final ADRs: where one of them grows it from, else after them. */
function valueBeforeFinalAdrs(name: string) {
  const now = valueAfterFinalAdrs(name)
  const [next] = FINAL_ADRS.flatMap((adr) => budgetGrowths(adr).growths).filter(
    (growth) => growth.name === name,
  )
  return next === undefined || now === null ? now : { value: next.from, quantum: now.quantum }
}

/** The value a budget has after the latest ADRs: where a change after them moves it from, else after those. */
function valueAfterLatestAdrs(name: string) {
  const now = valueBeforeFinalAdrs(name)
  const change = CHANGES_AFTER_LATEST_ADRS.find((candidate) => candidate.name === name)
  return change === undefined || now === null ? now : { value: change.from, quantum: now.quantum }
}

/**
 * The value a budget has after the post-ADR changes, from the latest ADR at `index` on: where a
 * still later one changes it from, else its value after the latest ADRs.
 */
function valueAfterLatestChanges(name: string, index = -1) {
  const [next] = ADRS_AFTER_LATEST_CHANGES.slice(index + 1)
    .flatMap((adr) => budgetGrowths(adr).growths)
    .filter((growth) => growth.name === name)
  return next === undefined
    ? valueAfterLatestAdrs(name)
    : { value: next.from, quantum: next.quantum }
}

/**
 * The value a budget has after the ADRs after the changes, from the one at `index` on: where a still
 * later one changes it from, else where a post-ADR change moves it from, else after those changes.
 */
function valueAfterLastAdrs(name: string, index = -1) {
  const [next] = ADRS_AFTER_CHANGES.slice(index + 1)
    .flatMap((adr) => budgetGrowths(adr).growths)
    .filter((growth) => growth.name === name)
  if (next !== undefined) return { value: next.from, quantum: next.quantum }
  const after = valueAfterLatestChanges(name)
  const change = CHANGES_AFTER_ADRS.find((candidate) => candidate.name === name)
  return change === undefined || after === null
    ? after
    : { value: change.from, quantum: after.quantum }
}

/** The value a budget has after the ADRs: where a later change moves it from, else after those. */
function valueAfterAdrs(name: string) {
  const change = LATER_CHANGES.find((candidate) => candidate.name === name)
  const after = valueAfterLastAdrs(name)
  return change === undefined || after === null
    ? after
    : { value: change.from, quantum: after.quantum }
}

/** The value a budget has after ADR 0089: where a later ADR grows it from, else after the ADRs. */
function valueAfter(name: string) {
  const later = LATER_ADRS.flatMap((adr) => budgetGrowths(adr).growths).filter(
    (growth) => growth.name === name,
  )
  const [next] = later
  return next === undefined ? valueAfterAdrs(name) : { value: next.from, quantum: next.quantum }
}

/** Each budget `changes` moves runs on from its previous change, in whole quanta, to `valueOf`. */
function expectChangesLeadTo(
  changes: readonly { name: string; from: number; to: number }[],
  valueOf: (name: string) => { value: unknown; quantum: unknown } | null,
) {
  for (const name of new Set(changes.map((change) => change.name))) {
    const now = valueOf(name)
    const own = changes.filter((change) => change.name === name)
    own.forEach(({ from, to }, index) => {
      expect(from, name).toBe(own[index - 1]?.to ?? from)
      expect(Math.abs(to - from) % Number(now?.quantum), name).toBe(0)
    })
    expect(now?.value, name).toBe(own.at(-1)?.to)
  }
}

describe('ADR 0089', () => {
  it("names every function of the Pi synchronous hooks' folder, as its rule reason does", () => {
    const reason = NODE_BUILTIN_OWNERS.find((owner) => owner.owners.includes(SYNC_HOOKS))?.reason
    for (const name of syncHookFunctions()) {
      expect(adrEntry(SYNC_HOOKS)).toContain(`\`${name}\``)
      expect(reason).toContain(name)
    }
  })

  it('states each budget growth in whole quanta of the budget it changed', () => {
    const { metrics, entries, growths } = budgetGrowths(ADR)
    expect(metrics).toEqual([
      'main.startup.<entry>.bytes',
      'main.startup.modules',
      'main.boot.bytes',
      'main.lazy-modules.bytes',
    ])
    expect(entries).toEqual(['gui', 'session-host', 'hive', 'run', 'mcp'])
    for (const { name, from, to, count, quantum } of growths) {
      expect(valueAfter(name), name).toEqual({ value: to, quantum })
      expect(from + count * quantum, name).toBe(to)
    }
  })

  it('leads each budget a later ADR grows again to its value now', () => {
    for (const adr of LATER_ADRS) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterAdrs(name), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })

  it('leads each budget a later change moves, in whole quanta, to where the next ADR starts', () => {
    expectChangesLeadTo(LATER_CHANGES, (name) => valueAfterLastAdrs(name))
  })

  it('leads each budget an ADR after the changes changes again to the next one, or to its value now', () => {
    for (const [index, adr] of ADRS_AFTER_CHANGES.entries()) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterLastAdrs(name, index), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })

  it('leads each budget a change after those ADRs moves, in whole quanta, to where the next ADR starts', () => {
    expectChangesLeadTo(CHANGES_AFTER_ADRS, (name) => valueAfterLatestChanges(name))
  })

  it('leads each budget an ADR after those changes changes again to the next one, or to its value now', () => {
    for (const [index, adr] of ADRS_AFTER_LATEST_CHANGES.entries()) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterLatestChanges(name, index), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })
  it('leads each budget a change after the latest ADRs moves, in whole quanta, to where the final ADR starts', () => {
    expectChangesLeadTo(CHANGES_AFTER_LATEST_ADRS, (name) => valueBeforeFinalAdrs(name))
  })

  it('leads each budget a final ADR grows, in whole quanta, to the next ADR or to its value now', () => {
    for (const adr of FINAL_ADRS) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterFinalAdrs(name), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })

  it('leads each budget an ADR after the final ones grows, in whole quanta, to where a later change starts', () => {
    for (const adr of ADRS_AFTER_FINAL) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterAdrsAfterFinal(name), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })

  it('leads each budget a change after the ADRs after the final ones moves, in whole quanta, to its value now', () => {
    expectChangesLeadTo(CHANGES_AFTER_ADRS_AFTER_FINAL, (name) => budget(name))
  })
})
