import type { ReferenceOrbit } from './bigfloat'

export type FractalId = 'mandelbrot' | 'burning-ship' | 'tricorn' | 'julia' | 'celtic' | 'sierpinski'

export type PaletteId = 'classic' | 'inferno' | 'viridis' | 'electric' | 'grayscale'

export type RendererBackend = 'webgpu' | 'workers'

export interface Viewport {
  /** Active fractal formula */
  fractal: FractalId
  /** Real part of the center coordinate (f64 approximation for display/shallow zoom) */
  centerX: number
  /** Imaginary part of the center coordinate (f64 approximation for display/shallow zoom) */
  centerY: number
  /** Complex-plane height of the viewport (smaller = more zoomed in) */
  scale: number
  /** Maximum iterations per pixel */
  maxIter: number
  /** Active color palette */
  palette: PaletteId
  /** Optional reference orbit for deep-zoom perturbation rendering */
  refOrbit?: ReferenceOrbit
}

export interface RenderStats {
  backend: RendererBackend
  lastFrameMs: number
  width: number
  height: number
}

export interface MandelbrotRenderer {
  readonly backend: RendererBackend
  resize(width: number, height: number): void
  render(viewport: Viewport): Promise<RenderStats>
  destroy(): void
}
