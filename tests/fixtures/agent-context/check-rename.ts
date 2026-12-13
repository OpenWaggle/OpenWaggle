import { readFileSync } from 'node:fs'
const all = ['src/api.mjs', 'src/profile.mjs', 'src/admin.mjs']
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n')
if (all.includes('fetchUsr') || !all.includes('fetchUser')) process.exit(1)
const profileModule = './src/profile.mjs'
const { profile } = await import(profileModule)
if (profile(2) !== 'Ada') process.exit(1)
