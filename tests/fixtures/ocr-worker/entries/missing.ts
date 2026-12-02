// An OCR worker entry that cannot load a module it needs at startup, as when packaging drops it.
throw Object.assign(new Error("Cannot find module './worker-script'"), { code: 'MODULE_NOT_FOUND' })
