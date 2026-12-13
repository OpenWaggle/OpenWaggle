/**
 * The localStorage key of the last appearance a window applied, kept so the startup frame and
 * skeleton open in it before the Session Host answers (maintainer decision 3). Read before the
 * first paint by the startup script (features/app-startup/startup-interface-scale.ts) and owned by
 * appearance-preferences-runtime.ts.
 */
export const APPEARANCE_PREFERENCES_CACHE_KEY = 'openwaggle.last-appearance-preferences.v1'
