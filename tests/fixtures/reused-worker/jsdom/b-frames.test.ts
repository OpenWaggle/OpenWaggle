/// <reference types="vitest/globals" />
import { appendFileSync } from 'node:fs'
it('still gets frame callbacks', async () => {
  appendFileSync(process.env.PID_LOG!, process.pid + '\n')
  const fired = await Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => resolve('frame'))),
    new Promise((resolve) => setTimeout(() => resolve('stalled'), 1_000)),
  ])
  expect(fired).toBe('frame')
})
it('starts with only head and body under the root element', () => {
  expect([...document.documentElement.children].map((element) => element.localName)).toEqual([
    'head',
    'body',
  ])
})
