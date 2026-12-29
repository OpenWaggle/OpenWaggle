/**
 * Origin and paths of the OpenWaggle Usage statistics and error-report endpoints (ADR 0044, 0045).
 * Kept in a leaf module apart from ./contract.ts so callers that only need the error-report tunnel
 * URL (such as the renderer's Sentry bundle) do not pull the event field tables into their bundle.
 * Dependency-free and alias-free, like ./contract.ts.
 */

/** Origin that serves the statistics endpoint, the error-report tunnel and the website. */
export const USAGE_STATISTICS_ORIGIN = 'https://openwaggle.ai'
export const USAGE_STATISTICS_EVENTS_PATH = '/api/v1/events'
export const USAGE_STATISTICS_ERROR_TUNNEL_PATH = '/api/v1/errors'
export const USAGE_STATISTICS_WEB_PATH = '/api/v1/web'
export const USAGE_STATISTICS_SNAPSHOT_PATH = '/api/v1/snapshot'
