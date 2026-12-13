/**
 * `jiti/static` and `jiti` in the main bundle: the main build resolves Pi's imports of them here
 * (scripts/vite/main-lazy-modules.ts), so the bundle holds no jiti. Pi imports one of them only
 * when it first loads an extension from a file (`import('./jiti-static-loader.js')` in its
 * extension loader), so this module, and the file it requires, load then and never at startup.
 */
import { loadJitiModule } from './jiti-module'

export const createJiti = loadJitiModule()
