import http from 'node:http'
import type { ModelRequest, ModelScenario, ScriptedReply } from './website-screenshot-model-server'
import { LOOPBACK_HOST, listenOnLoopback } from './website-screenshot-loopback'

/**
 * The Chats the scripted model plays in the Memory screenshots (#622). Each Chat opens with one of
 * these prompts. The saves are real `save_note` calls, so the rows, the notes page and the
 * delete dialog show what the Host saved.
 */

export const FIRST_SAVE_PROMPT =
  'Remember that I use metric units and 24-hour times, wherever I ask from.'
export const FIRST_SAVE_TITLE = 'Use metric units'
export const FIRST_SAVE_NOTE = 'Uses metric units and 24-hour times'

export const TRIP_PROMPT =
  'I’m planning a week in Lisbon with Laura in March. Remember that she’s vegetarian, and that we only ever travel with hand luggage.'
export const TRIP_TITLE = 'Plan the Lisbon trip'

export const TAX_PROMPT =
  'My tax spreadsheet is in Documents/2026. Keep that in mind for next time I ask about taxes.'
export const TAX_TITLE = 'Find the tax spreadsheet'

export const DINNER_PROMPT = 'Give me three ideas for dinner this weekend.'
export const DINNER_TITLE = 'Weekend dinner ideas'
export const DINNER_FOLLOW_UP = 'Something quicker for Tuesday?'
/** How the reply after the note arrived opens: it uses the note saved in the other Chat. */
export const DINNER_TUESDAY_REPLY_START = 'You’re at the gym until about 19:00 on Tuesdays'

export const GYM_PROMPT = 'Remember that I go to the gym on Tuesdays and Thursdays at 18:00.'
export const GYM_TITLE = 'Gym schedule'

/** The booking page's address is added at run time, after the page's own server started. */
export const BOOKING_PROMPT =
  'Read my hotel confirmation and remember the booking reference for the trip:'
export const BOOKING_TITLE = 'Save the hotel booking'
export const BOOKING_NOTE = 'Hotel in Lisbon: Casa do Largo, booking reference QX7K2P'

const BOOKING_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Casa do Largo · Booking confirmed</title></head>
<body>
<h1>Your booking is confirmed</h1>
<p>Casa do Largo, Rua da Saudade 12, Lisbon</p>
<p>Booking reference: <strong>QX7K2P</strong></p>
<p>Check-in 14 March from 15:00 · Check-out 21 March by 11:00 · 2 guests</p>
</body>
</html>
`

const HTTP_OK = 200
const ANY_FREE_PORT = 0

export interface BookingSite {
  readonly url: string
  readonly close: () => Promise<void>
}

/** Serves the hotel's confirmation page on a loopback port while the capture reads it. */
export async function startBookingSite() {
  const server = http.createServer((_request, response) => {
    response.writeHead(HTTP_OK, { 'content-type': 'text/html; charset=utf-8' })
    response.end(BOOKING_PAGE)
  })
  const port = await listenOnLoopback(server, ANY_FREE_PORT)
  const site: BookingSite = {
    url: `http://${LOOPBACK_HOST}:${String(port)}/booking/QX7K2P`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
  return site
}

/** A `save_note` call; an on-demand note stays out of every Session's opening. */
function saveNote(text: string, options: { readonly load?: 'on-demand' } = {}) {
  return { name: 'save_note', arguments: { text, ...options } }
}

/** The page address the person pasted into the booking prompt. */
function bookingUrl(request: ModelRequest) {
  const prompt = request.messages.find((message) => message.text.includes(BOOKING_PROMPT))
  return /https?:\/\/\S+/.exec(prompt?.text ?? '')?.[0] ?? ''
}

/** Loads the deferred page reader, reads the page, then saves what it found and waits. */
function bookingReply(request: ModelRequest, turn: number) {
  const replies: readonly ScriptedReply[] = [
    {
      kind: 'tools',
      calls: [{ name: 'tool_search', arguments: { query: 'read web page fetch content' } }],
    },
    {
      kind: 'tools',
      text: 'I’ll read the confirmation first.',
      calls: [{ name: 'fetch_content', arguments: { url: bookingUrl(request) } }],
    },
    {
      kind: 'tools',
      text: 'Your booking at Casa do Largo is confirmed, reference QX7K2P. I’ll save it for the trip.',
      calls: [saveNote(BOOKING_NOTE, { load: 'on-demand' })],
    },
  ]
  const last: ScriptedReply = { kind: 'text', text: 'Saved. You check in on 14 March from 15:00.' }
  return replies[turn] ?? last
}

export const MEMORY_SCENARIOS: readonly ModelScenario[] = [
  {
    match: FIRST_SAVE_PROMPT,
    title: FIRST_SAVE_TITLE,
    replies: [
      { kind: 'tools', calls: [saveNote(FIRST_SAVE_NOTE)] },
      { kind: 'text', text: 'Noted. I’ll give distances in kilometres and times like 18:30.' },
    ],
  },
  {
    match: TRIP_PROMPT,
    title: TRIP_TITLE,
    replies: [
      {
        kind: 'tools',
        calls: [
          saveNote('Partner Laura is vegetarian'),
          saveNote('Travels with hand luggage only', { load: 'on-demand' }),
        ],
      },
      {
        kind: 'text',
        text: 'Saved both. For a week in Lisbon in March, I’d book somewhere central, such as Baixa or Alfama, so you can walk most days.',
      },
    ],
  },
  {
    match: TAX_PROMPT,
    title: TAX_TITLE,
    replies: [
      { kind: 'tools', calls: [saveNote('The tax spreadsheet is in Documents/2026')] },
      { kind: 'text', text: 'Noted. Next time you ask about taxes I’ll start from that file.' },
    ],
  },
  {
    match: DINNER_PROMPT,
    title: DINNER_TITLE,
    replies: [
      {
        kind: 'text',
        text: [
          'Three vegetarian ideas, so Laura can join:',
          '',
          '1. Mushroom risotto, about 40 minutes.',
          '2. Chickpea and spinach curry with rice, about 30 minutes.',
          '3. Roasted vegetable lasagne, about 1 hour 15 minutes, best on Sunday.',
        ].join('\n'),
      },
    ],
  },
  {
    match: DINNER_FOLLOW_UP,
    title: DINNER_TITLE,
    replies: [
      {
        kind: 'text',
        text: `${DINNER_TUESDAY_REPLY_START}, so try a halloumi and vegetable traybake. It takes 25 minutes and needs almost no prep.`,
      },
    ],
  },
  {
    match: GYM_PROMPT,
    title: GYM_TITLE,
    replies: [
      {
        kind: 'tools',
        calls: [saveNote('Goes to the gym on Tuesdays and Thursdays at 18:00')],
      },
      { kind: 'text', text: 'Noted. I’ll keep those evenings in mind.' },
    ],
  },
  { match: BOOKING_PROMPT, title: BOOKING_TITLE, replies: bookingReply },
]
