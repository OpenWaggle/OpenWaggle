/**
 * Lightweight zero-dependency Canvas2D confetti burst for the GitHub star thank-you card.
 * Loaded dynamically only after starring succeeds, and skipped when reduced motion is active.
 */

const PARTICLE_COUNT = 120
const MAX_TICKS = 140
const FULL_CIRCLE_RADIANS = Math.PI + Math.PI
const MIN_SPEED_PX = 4
const SPEED_VARIANCE_PX = 10
const GRAVITY_PX = 0.28
const AIR_DRAG = 0.96
const MIN_PARTICLE_WIDTH_PX = 5
const PARTICLE_WIDTH_VARIANCE_PX = 5
const MIN_PARTICLE_HEIGHT_PX = 3
const PARTICLE_HEIGHT_VARIANCE_PX = 4
const SPIN_RANGE_RADIANS = 0.25
const HALF = 0.5
const DEFAULT_ORIGIN_X = 0.85
const DEFAULT_ORIGIN_Y = 0.14
const CANVAS_Z_INDEX = '10000'
const FADE_START_RATIO = 0.6

const THEME_COLOR_TOKENS = [
  '--color-accent',
  '--color-success',
  '--color-info',
  '--color-review',
  '--color-plan',
  '--color-warning',
] as const

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  width: number
  height: number
  rotation: number
  spin: number
  color: string
}

function isReducedMotionActive() {
  if (document.documentElement.dataset.motion === 'reduced') return true
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function resolvePalette() {
  const styles = getComputedStyle(document.documentElement)
  const resolved = THEME_COLOR_TOKENS.map((token) => styles.getPropertyValue(token).trim()).filter(
    (value) => value.length > 0,
  )
  return resolved.length > 0 ? resolved : ['currentColor']
}

function createParticles(originX: number, originY: number, palette: readonly string[]) {
  const particles: Particle[] = []
  for (let index = 0; index < PARTICLE_COUNT; index += 1) {
    const angle = Math.random() * FULL_CIRCLE_RADIANS
    const speed = MIN_SPEED_PX + Math.random() * SPEED_VARIANCE_PX
    particles.push({
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - MIN_SPEED_PX * HALF,
      width: MIN_PARTICLE_WIDTH_PX + Math.random() * PARTICLE_WIDTH_VARIANCE_PX,
      height: MIN_PARTICLE_HEIGHT_PX + Math.random() * PARTICLE_HEIGHT_VARIANCE_PX,
      rotation: Math.random() * FULL_CIRCLE_RADIANS,
      spin: (Math.random() - HALF) * SPIN_RANGE_RADIANS,
      color: palette[index % palette.length] ?? 'currentColor',
    })
  }
  return particles
}

export interface ConfettiOrigin {
  readonly x: number
  readonly y: number
}

/** Plays one confetti burst centered at `origin` (viewport fractions 0..1) and removes its canvas. */
export function celebrateStar(origin?: ConfettiOrigin) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (isReducedMotionActive()) return

  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  if (viewportWidth <= 0 || viewportHeight <= 0) return

  const canvas = document.createElement('canvas')
  const devicePixelRatio = window.devicePixelRatio || 1
  canvas.width = Math.round(viewportWidth * devicePixelRatio)
  canvas.height = Math.round(viewportHeight * devicePixelRatio)
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: `${String(viewportWidth)}px`,
    height: `${String(viewportHeight)}px`,
    pointerEvents: 'none',
    zIndex: CANVAS_Z_INDEX,
  })

  const context = canvas.getContext('2d')
  if (!context) return
  context.scale(devicePixelRatio, devicePixelRatio)
  document.body.append(canvas)

  const originX = (origin?.x ?? DEFAULT_ORIGIN_X) * viewportWidth
  const originY = (origin?.y ?? DEFAULT_ORIGIN_Y) * viewportHeight
  const particles = createParticles(originX, originY, resolvePalette())

  let tick = 0
  const drawFrame = () => {
    tick += 1
    context.clearRect(0, 0, viewportWidth, viewportHeight)
    const progress = tick / MAX_TICKS
    const alpha =
      progress <= FADE_START_RATIO
        ? 1
        : Math.max(0, 1 - (progress - FADE_START_RATIO) / (1 - FADE_START_RATIO))
    context.globalAlpha = alpha

    for (const particle of particles) {
      particle.vx *= AIR_DRAG
      particle.vy = particle.vy * AIR_DRAG + GRAVITY_PX
      particle.x += particle.vx
      particle.y += particle.vy
      particle.rotation += particle.spin

      context.save()
      context.translate(particle.x, particle.y)
      context.rotate(particle.rotation)
      context.fillStyle = particle.color
      context.fillRect(
        -particle.width * HALF,
        -particle.height * HALF,
        particle.width,
        particle.height,
      )
      context.restore()
    }

    if (tick < MAX_TICKS) {
      window.requestAnimationFrame(drawFrame)
    } else {
      canvas.remove()
    }
  }

  window.requestAnimationFrame(drawFrame)
}
