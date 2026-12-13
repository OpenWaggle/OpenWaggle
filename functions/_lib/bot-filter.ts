/**
 * Crawlers, link previews, monitors and browser automation. The install script counts every
 * other client, since it is meant for a terminal.
 */
const CRAWLER_USER_AGENT =
  /bot\b|crawl|spider|slurp|archiver|headless|lighthouse|pagespeed|phantomjs|puppeteer|playwright|selenium|webdriver|scrapy|facebookexternalhit|embedly|whatsapp|skypeuripreview|uptime|pingdom|statuscake/iu

/** HTTP libraries and command-line clients: automated for a web page, expected for the script. */
const SCRIPT_USER_AGENT =
  /curl\/|wget\/|python-|aiohttp|httpx|go-http-client|okhttp|java\/|libwww|axios\/|node-fetch|undici|postman|insomnia/iu

/** A browser User-Agent is far longer than this; shorter ones come from scripts. */
const MINIMUM_BROWSER_USER_AGENT_LENGTH = 20

/** Obvious crawlers, whose fetches of the install script are not counted. */
export function isLikelyCrawler(userAgent: string) {
  return CRAWLER_USER_AGENT.test(userAgent)
}

/** Obvious automated clients, whose page views are dropped before they are counted. */
export function isLikelyBot(userAgent: string) {
  if (userAgent.trim().length < MINIMUM_BROWSER_USER_AGENT_LENGTH) return true
  return isLikelyCrawler(userAgent) || SCRIPT_USER_AGENT.test(userAgent)
}
