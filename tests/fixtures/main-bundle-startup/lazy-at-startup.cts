// A main bundle whose initializer, run at startup, calls the lazy stand-in that requires sharp:
// the shape Rolldown emits (main-bundle-startup-externals.integration.test.ts). No type syntax,
// so the static check reads it as the bundle it stands for.
const electron = require('electron')
const lazy = { exports: null, sharp: null }
const requireSharp = () => (lazy.exports ??= require('sharp'))
const initImage = () => {
  lazy.sharp = requireSharp()
}
initImage()
electron.app.whenReady()
