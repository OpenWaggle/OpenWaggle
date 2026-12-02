// A main bundle whose initializer runs only on use, and that needs `--version` as its argument
// (main-bundle-startup-externals.integration.test.ts).
const electron = require('electron')
const lazy = { exports: null, sharp: null }
const requireSharp = () => (lazy.exports ??= require('sharp'))
const initImage = () => {
  lazy.sharp = requireSharp()
}
module.exports = {
  electron,
  resize: () => {
    initImage()
    return lazy.sharp
  },
}
if (process.argv[2] !== '--version') throw new Error(`argv ${process.argv.slice(2).join(' ')}`)
