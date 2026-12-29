import type { CheckServedResponse } from '../visualization-check-routing'

/**
 * Stand-ins for the public web the regression fixtures load from (jsdelivr, plot.ly, the Tailwind
 * CDN, an avatar host): the integration test answers those requests itself, so it needs no network
 * and cannot be flaky. Each script is a few lines that give the fixture the library's global and
 * the behaviour the fixture relies on; none is a copy of a library.
 */

const JAVASCRIPT = 'text/javascript; charset=utf-8'

/** A chainable stand-in for d3: `select(...)` wraps a real element, and `attr` sets real attributes. */
const D3_STUB = `
(() => {
  const chain = (element) => {
    const api = new Proxy(function () {}, {
      get(_target, name) {
        if (typeof name === 'symbol') return name === Symbol.toPrimitive ? () => 0 : undefined
        if (name === 'attr') return (key, value) => { if (element) element.setAttribute(key, String(value)); return api }
        if (name === 'select') return (selector) => chain(element ? element.querySelector(selector) : null)
        return () => api
      },
      apply: () => api,
    })
    return api
  }
  window.d3 = new Proxy({ select: (target) => chain(typeof target === 'string' ? document.querySelector(target) : target) }, {
    get: (target, name) => (name in target ? target[name] : () => chain(null)),
  })
})()
`

const CHART_STUB = `
window.Chart = function (canvas) {
  const context = canvas.getContext('2d')
  context.fillStyle = '#3b82f6'
  context.fillRect(10, 10, 120, 80)
}
`

const PLOTLY_STUB = `
window.Plotly = {
  newPlot(id) {
    const element = document.getElementById(id)
    element.innerHTML = '<svg width="320" height="200"><rect width="320" height="200" fill="#dbeafe"></rect><text x="20" y="40">plot</text></svg>'
  },
}
`

const TAILWIND_STUB = `
const style = document.createElement('style')
style.textContent = '.p-4{padding:1rem}.grid{display:grid}.grid-cols-3{grid-template-columns:repeat(3,1fr)}.gap-2{gap:.5rem}.rounded{border-radius:.25rem}.bg-slate-100{background:#f1f5f9}.p-2{padding:.5rem}'
document.head.append(style)
`

const SORTABLE_STUB = `
window.Sortable = { create(element) { element.dataset.sortable = 'ready'; return { destroy() {} } } }
`

const AVATAR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#6366f1"/></svg>'

function script(body: string) {
  return {
    status: 200,
    headers: { 'content-type': JAVASCRIPT, 'access-control-allow-origin': '*' },
    body,
  } satisfies CheckServedResponse
}

const RESPONSES = new Map<string, CheckServedResponse>([
  ['https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js', script(D3_STUB)],
  ['https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js', script(CHART_STUB)],
  ['https://cdn.jsdelivr.net/npm/sortablejs@1.15.2/Sortable.min.js', script(SORTABLE_STUB)],
  ['https://cdn.plot.ly/plotly-2.27.0.min.js', script(PLOTLY_STUB)],
  ['https://cdn.tailwindcss.com/', script(TAILWIND_STUB)],
  [
    'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json',
    {
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body: JSON.stringify({ objects: { states: {}, counties: {}, nation: {} } }),
    },
  ],
  ['https://cdn.example.test/missing.js', { status: 404, headers: {}, body: 'not found' }],
  [
    'https://cdn.example.test/missing-module.js',
    {
      status: 404,
      headers: { 'access-control-allow-origin': '*' },
      body: 'not found',
    },
  ],
  [
    'https://cdn.example.test/redirect-http-local',
    {
      status: 302,
      headers: { location: 'http://127.0.0.1:8443/admin' },
      body: '',
    },
  ],
  [
    'https://cdn.example.test/redirect-https-local',
    {
      status: 302,
      headers: { location: 'https://127.0.0.1:8443/admin' },
      body: '',
    },
  ],
  [
    'https://cdn.example.test/redirect-http-downgrade',
    {
      status: 302,
      headers: { location: 'http://cdn.example.test/plain.js' },
      body: '',
    },
  ],
  [
    'https://cdn.example.test/redirect-relative',
    {
      status: 302,
      headers: { location: '/redirect-target.json' },
      body: '',
    },
  ],
  [
    'https://cdn.example.test/redirect-target.json',
    {
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body: JSON.stringify({ ok: true }),
    },
  ],
  [
    'https://elsewhere.example.test/',
    {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: '<!doctype html><title>elsewhere</title><p>another document</p>',
    },
  ],
  [
    'https://avatars.githubusercontent.com/u/1?v=4',
    { status: 200, headers: { 'content-type': 'image/svg+xml' }, body: AVATAR_SVG },
  ],
])

/** The stand-in for a public URL the fixtures load, or null for any other URL. */
export function answerFixturePublicRequest(url: string) {
  return RESPONSES.get(url) ?? null
}
