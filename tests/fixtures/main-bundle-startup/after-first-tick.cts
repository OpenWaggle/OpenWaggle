// A main bundle that requires sharp one macrotask after it loads, and then throws unless it got
// `--version` as a packaged app's binary gets its arguments, with no script path before them
// (main-bundle-startup-externals.integration.test.ts).
const electron = require('electron')
setTimeout(() => {
  require('sharp')
  if (process.argv[1] !== '--version') throw new Error(`argv ${process.argv.slice(1).join(' ')}`)
}, 0)
module.exports = { electron }
