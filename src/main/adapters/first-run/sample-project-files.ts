/**
 * The bundled sample project the first-run checklist opens (docs/specs/first-run-checklist.md):
 * a tiny, dependency-free shopping-cart module with one deliberate bug and a test that shows it,
 * so a first prompt has something real to read and fix without the person's own repository. Its
 * text lives here, in the app, so preparing it needs no network.
 */
import { SAMPLE_PROJECT_FOLDER_NAME } from '@shared/constants/first-run'

const README = `# OpenWaggle sample project

A tiny project to try OpenWaggle on, without opening one of your own repositories.
OpenWaggle created it in its own data folder; change or delete anything here.

- \`src/cart.js\`: adds up a shopping cart and formats the total.
- \`test/cart.test.js\`: tests for it, run with \`node --test\` (Node.js 18 or later).

There is a bug: a cart with more than one of an item reports the wrong total.
Ask the agent to find it and fix it.
`

const AGENTS = `# Instructions for agents

This is OpenWaggle's sample project. Keep changes small and explain each one.
The tests run with \`node --test\` and need no packages; do not install any.
`

const PACKAGE_JSON = `${JSON.stringify(
  {
    name: SAMPLE_PROJECT_FOLDER_NAME,
    private: true,
    type: 'module',
    scripts: { test: 'node --test' },
  },
  null,
  2,
)}\n`

const CART = `/**
 * Adds up a cart. Each item has a price in cents and a quantity.
 * @param {{ name: string, priceCents: number, quantity: number }[]} items
 */
export function cartTotalCents(items) {
  let total = 0
  for (const item of items) {
    total += item.priceCents
  }
  return total
}

/** Formats cents as dollars, for example 1999 as "$19.99". */
export function formatCents(cents) {
  return \`$\${(cents / 100).toFixed(2)}\`
}
`

const CART_TEST = `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cartTotalCents, formatCents } from '../src/cart.js'

test('formats cents as dollars', () => {
  assert.equal(formatCents(1999), '$19.99')
})

test('adds up one of each item', () => {
  const items = [
    { name: 'Notebook', priceCents: 450, quantity: 1 },
    { name: 'Pen', priceCents: 120, quantity: 1 },
  ]
  assert.equal(cartTotalCents(items), 570)
})

test('counts every unit of an item', () => {
  const items = [
    { name: 'Notebook', priceCents: 450, quantity: 2 },
    { name: 'Pen', priceCents: 120, quantity: 3 },
  ]
  assert.equal(cartTotalCents(items), 1260)
})
`

/** Each file of the sample project, by its path inside the project folder. */
export const SAMPLE_PROJECT_FILES: Readonly<Record<string, string>> = {
  'README.md': README,
  'AGENTS.md': AGENTS,
  'package.json': PACKAGE_JSON,
  'src/cart.js': CART,
  'test/cart.test.js': CART_TEST,
}
