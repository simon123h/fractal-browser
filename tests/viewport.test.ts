import { describe, expect, it } from 'vitest'
import type { Viewport } from '../src/renderers/types'

describe('Viewport defaults', () => {
  it('represents a valid Mandelbrot viewport', () => {
    const vp: Viewport = {
      fractal: 'mandelbrot',
      centerX: -0.5,
      centerY: 0,
      scale: 2.6,
      maxIter: 256,
      palette: 'classic',
    }
    expect(vp.scale).toBeGreaterThan(0)
    expect(vp.maxIter).toBeGreaterThanOrEqual(64)
  })
})
