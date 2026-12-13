import { OVERLAY_Z_INDEX, TOOL_ATTRIBUTE } from './element-picker-constants'

/** Inline style of the overlay host: covers the viewport and lets pointer events through. */
export const OVERLAY_HOST_STYLE = [
  'all:initial',
  'position:fixed',
  'inset:0',
  `z-index:${String(OVERLAY_Z_INDEX)}`,
  'pointer-events:none',
  'color-scheme:dark',
  'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
].join(';')

/** The stylesheet inside the overlay's closed shadow root. */
export const OVERLAY_SHADOW_STYLE = [
  ':host{--ow-accent:#60a5fa;--ow-accent-strong:#2563eb;--ow-bg:#0f172a;--ow-panel:#111827;--ow-input:#020617;--ow-border:#475569;--ow-fg:#f8fafc;--ow-muted:#94a3b8}',
  '*{box-sizing:border-box}',
  '.root{position:fixed;inset:0;pointer-events:none;color:var(--ow-fg);font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}',
  '.box{position:fixed;display:none;box-sizing:border-box;border:2px solid var(--ow-accent);border-radius:3px;background:rgba(37,99,235,.12);pointer-events:none}',
  '.target-label{position:fixed;max-width:280px;overflow:hidden;padding:2px 6px;border-radius:4px;background:var(--ow-accent-strong);color:white;font:600 11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;text-overflow:ellipsis;pointer-events:none}',
  '.ink{position:fixed;inset:0;overflow:visible;pointer-events:none}',
  '.toolbar{position:fixed;top:10px;left:50%;display:flex;align-items:center;gap:2px;transform:translateX(-50%);padding:4px;border:1px solid var(--ow-border);border-radius:8px;background:rgba(15,23,42,.96);box-shadow:0 10px 30px rgba(0,0,0,.3);pointer-events:auto;backdrop-filter:blur(12px)}',
  '.toolbar-separator{width:1px;height:20px;margin:0 3px;background:var(--ow-border)}',
  '.status{max-width:150px;padding:0 6px;color:var(--ow-muted);font:11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  'button{appearance:none;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--ow-fg);font:500 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer}',
  'button:hover{background:#1e293b}',
  'button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--ow-accent);outline-offset:1px}',
  'button.tool{height:30px;padding:0 9px}',
  'button.tool[aria-pressed=true]{background:rgba(96,165,250,.16);color:#93c5fd}',
  'button.icon{display:grid;width:30px;height:30px;place-items:center;color:var(--ow-muted);font-size:16px}',
  'button.primary{height:32px;padding:0 12px;border-color:var(--ow-accent-strong);background:var(--ow-accent-strong);color:white}',
  'button.primary:hover{background:#1d4ed8}',
  'button:disabled{cursor:not-allowed;opacity:.5}',
  '.draw-options{display:none;align-items:center;gap:5px;padding:0 4px}',
  '.draw-options[data-visible=true]{display:flex}',
  '.draw-options input[type=color]{width:24px;height:24px;padding:1px;border:1px solid var(--ow-border);border-radius:5px;background:var(--ow-input)}',
  '.draw-options input[type=range]{width:72px;accent-color:var(--ow-accent)}',
  '.editor{position:fixed;display:none;width:min(380px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:hidden;border:1px solid var(--ow-border);border-radius:10px;background:rgba(15,23,42,.97);box-shadow:0 18px 48px rgba(0,0,0,.38);pointer-events:auto;backdrop-filter:blur(12px)}',
  '.composer{display:flex;align-items:flex-start;gap:7px;padding:8px}',
  '.composer textarea{min-width:0;min-height:32px;max-height:96px;flex:1;resize:none;overflow-y:hidden;padding:6px 2px;border:0;border-bottom:1px solid transparent;background:transparent;color:var(--ow-fg);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}',
  '.composer textarea::placeholder{color:var(--ow-muted)}',
  '.composer textarea:focus{border-bottom-color:var(--ow-accent);outline:0}',
  '.drag{display:none;width:24px;height:32px;color:var(--ow-muted);cursor:grab;font-size:17px}',
  '.editor[data-expanded=true] .drag{display:block}',
  '.style-panel{display:none;max-height:min(330px,calc(100vh - 150px));overflow:auto;padding:4px 10px 10px;border-top:1px solid var(--ow-border);background:rgba(2,6,23,.3)}',
  '.editor[data-expanded=true] .style-panel[data-has-elements=true]{display:block}',
  '.style-section{display:grid;gap:5px;padding:8px 0;border-bottom:1px solid rgba(71,85,105,.7)}',
  '.style-section:last-child{border-bottom:0}',
  '.field{display:grid;min-height:28px;grid-template-columns:92px minmax(0,1fr);align-items:center;gap:8px;color:var(--ow-muted);font-size:11px;font-weight:600}',
  '.field input:not([type=color]):not([type=range]),.field select{width:100%;height:28px;min-width:0;padding:0 7px;border:1px solid var(--ow-border);border-radius:5px;background:var(--ow-input);color:var(--ow-fg);font:11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace}',
  '.color-control{display:grid;grid-template-columns:26px minmax(0,1fr);align-items:center;gap:4px;padding:2px;border:1px solid var(--ow-border);border-radius:5px;background:var(--ow-input)}',
  '.color-control input[type=color]{width:22px;height:22px;padding:0;border:0;border-radius:4px;background:transparent}',
  '.color-control input[type=text]{height:22px!important;padding:0 3px!important;border:0!important}',
  '.hint{margin:0;padding:6px 10px 0;color:var(--ow-muted);font-size:11px}',
  '.limit{color:#fbbf24}',
].join('')

/** Added to the page itself: a crosshair over the page while a tool is active. */
export const OVERLAY_CURSOR_STYLE = `html[${TOOL_ATTRIBUTE}] body,html[${TOOL_ATTRIBUTE}] body *{cursor:crosshair!important}`

/** Background of a marked region's box. */
export const REGION_BACKGROUND = 'rgba(37,99,235,.07)'
