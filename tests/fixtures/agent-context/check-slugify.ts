import process from 'node:process'
const slugifyModule = './src/slugify.mjs'
const { slugify } = await import(slugifyModule)
const cases = [
  ['  Hello, World!! ', 'hello-world'],
  ['Already-ok', 'already-ok'],
  ['--A  B--', 'a-b'],
  ['Ünïcode Text', 'n-code-text'],
]
for (const [input, expected] of cases)
  if (slugify(input) !== expected) {
    console.log(input, slugify(input))
    process.exit(1)
  }
