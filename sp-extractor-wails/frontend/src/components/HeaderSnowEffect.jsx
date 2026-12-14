import { useEffect, useRef } from 'react'
import {
  createSnowField,
  resizeSnowField,
  stepSnowField,
  updatePointerState,
  clearPointerState,
} from '../utils/snowSimulation'

function makeFlakeSprite(stops) {
  const size = 24
  const half = size / 2
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half)
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color)
  }
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)
  return canvas
}

function createSprites() {
  return {
    cool: makeFlakeSprite([
      [0, 'rgba(224, 242, 254, 0.95)'],
      [0.42, 'rgba(186, 230, 253, 0.42)'],
      [1, 'rgba(186, 230, 253, 0)'],
    ]),
    soft: makeFlakeSprite([
      [0, 'rgba(255, 255, 255, 0.98)'],
      [0.36, 'rgba(224, 242, 254, 0.56)'],
      [0.72, 'rgba(194, 231, 255, 0.16)'],
      [1, 'rgba(194, 231, 255, 0)'],
    ]),
    bright: makeFlakeSprite([
      [0, 'rgba(255, 255, 255, 1)'],
      [0.3, 'rgba(240, 249, 255, 0.78)'],
      [0.62, 'rgba(194, 231, 255, 0.24)'],
      [1, 'rgba(194, 231, 255, 0)'],
    ]),
  }
}

function renderSnowField(ctx, field, sprites) {
  const { width, height } = field
  ctx.clearRect(0, 0, width, height)

  // 1. Subtle wintry frost atmosphere along top edge and upper corners
  const topFrost = ctx.createLinearGradient(0, 0, 0, Math.min(18, height * 0.35))
  topFrost.addColorStop(0, 'rgba(194, 231, 255, 0.06)')
  topFrost.addColorStop(1, 'rgba(194, 231, 255, 0)')
  ctx.fillStyle = topFrost
  ctx.fillRect(0, 0, width, Math.min(18, height * 0.35))

  const cornerRadius = Math.min(160, width * 0.18)
  const leftCorner = ctx.createRadialGradient(0, 0, 0, 0, 0, cornerRadius)
  leftCorner.addColorStop(0, 'rgba(214, 240, 255, 0.075)')
  leftCorner.addColorStop(1, 'rgba(214, 240, 255, 0)')
  ctx.fillStyle = leftCorner
  ctx.fillRect(0, 0, cornerRadius, height)

  const rightCorner = ctx.createRadialGradient(width, 0, 0, width, 0, cornerRadius)
  rightCorner.addColorStop(0, 'rgba(214, 240, 255, 0.075)')
  rightCorner.addColorStop(1, 'rgba(214, 240, 255, 0)')
  ctx.fillStyle = rightCorner
  ctx.fillRect(width - cornerRadius, 0, cornerRadius, height)

  // 2. Falling snowflakes (far -> mid -> near) with soft top/bottom edge fades
  for (let i = 0; i < field.flakes.length; i++) {
    const f = field.flakes[i]
    const fadeTop = f.y < 8 ? Math.max(0, (f.y + 4) / 12) : 1
    const distBottom = height - f.y
    const fadeBottom = distBottom < 10 ? Math.max(0, distBottom / 10) : 1
    const twinkle = f.layerIndex === 0
      ? 1
      : 0.84 + 0.16 * Math.sin(field.time * f.twinkleSpeed + f.twinklePhase)
    const alpha = f.opacity * fadeTop * fadeBottom * twinkle
    if (alpha <= 0.015) continue

    const sprite = sprites[f.sprite] || sprites.soft
    const drawSize = f.radius * 2.8
    ctx.globalAlpha = alpha
    ctx.drawImage(sprite, f.x - drawSize * 0.5, f.y - drawSize * 0.5, drawSize, drawSize)
  }
  ctx.globalAlpha = 1
}

export default function HeaderSnowEffect({ enabled, containerRef }) {
  const wrapperRef = useRef(null)
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!enabled) return undefined

    const canvas = canvasRef.current
    const wrapper = wrapperRef.current
    const interactionEl = containerRef?.current || wrapper
    if (!canvas || !wrapper) return undefined

    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    const sprites = createSprites()
    let field = null
    let rafId = 0
    let lastFrameMs = 0
    let isDisposed = false

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let reducedMotion = Boolean(motionQuery?.matches)

    const syncCanvasSize = () => {
      const rect = wrapper.getBoundingClientRect()
      const cssW = Math.max(1, Math.round(rect.width))
      const cssH = Math.max(1, Math.round(rect.height))
      const dpr = Math.min(window.devicePixelRatio || 1, 2)

      canvas.width = Math.round(cssW * dpr)
      canvas.height = Math.round(cssH * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      field = field ? resizeSnowField(field, cssW, cssH) : createSnowField(cssW, cssH)
      renderSnowField(ctx, field, sprites)
    }

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (nowMs) => {
      if (isDisposed || document.hidden || reducedMotion) {
        rafId = 0
        return
      }
      if (!lastFrameMs) lastFrameMs = nowMs
      const dt = (nowMs - lastFrameMs) / 1000
      lastFrameMs = nowMs

      if (field) {
        stepSnowField(field, dt, nowMs)
        renderSnowField(ctx, field, sprites)
      }
      rafId = requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (isDisposed || document.hidden || reducedMotion || rafId) return
      lastFrameMs = 0
      rafId = requestAnimationFrame(tick)
    }

    syncCanvasSize()
    startLoop()

    const resizeObserver = new ResizeObserver(() => {
      syncCanvasSize()
    })
    resizeObserver.observe(wrapper)

    const handleMouseMove = (e) => {
      if (!field || reducedMotion) return
      const rect = wrapper.getBoundingClientRect()
      updatePointerState(field, e.clientX - rect.left, e.clientY - rect.top, performance.now())
    }

    const handleMouseLeave = () => {
      if (field) clearPointerState(field)
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop()
      } else {
        startLoop()
      }
    }

    const handleMotionChange = (e) => {
      reducedMotion = Boolean(e.matches)
      if (reducedMotion) {
        stopLoop()
        if (field) renderSnowField(ctx, field, sprites)
      } else {
        startLoop()
      }
    }

    interactionEl?.addEventListener('mousemove', handleMouseMove, { passive: true })
    interactionEl?.addEventListener('mouseleave', handleMouseLeave, { passive: true })
    document.addEventListener('visibilitychange', handleVisibilityChange)
    motionQuery?.addEventListener?.('change', handleMotionChange)

    return () => {
      isDisposed = true
      stopLoop()
      resizeObserver.disconnect()
      interactionEl?.removeEventListener('mousemove', handleMouseMove)
      interactionEl?.removeEventListener('mouseleave', handleMouseLeave)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      motionQuery?.removeEventListener?.('change', handleMotionChange)
    }
  }, [enabled, containerRef])

  if (!enabled) return null

  return (
    <div
      ref={wrapperRef}
      aria-hidden="true"
      className="absolute inset-0 overflow-hidden pointer-events-none z-0"
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  )
}
