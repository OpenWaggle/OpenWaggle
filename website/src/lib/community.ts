// The OpenWaggle community Discord server, defined once. `website/public/_redirects` sends
// `DISCORD_URL` to `DISCORD_INVITE_URL`, so every link survives a new invite: change the invite
// here and in `_redirects`, nowhere else. README.md, CONTRIBUTING.md and the issue forms cannot read
// this file, so `community-links.unit.test.ts` fails when they drift from it.

/** The address every page, README and issue form links to. */
export const DISCORD_URL = 'https://openwaggle.ai/discord'

/** Where `DISCORD_URL` redirects: a Discord invite that never expires and has no use limit. */
export const DISCORD_INVITE_URL = 'https://discord.gg/INVITE_CODE_PENDING'
