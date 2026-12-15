export type PaletteId = 'classic' | 'inferno' | 'viridis' | 'electric' | 'grayscale'

export type RendererBackend = 'webgpu' | 'workers'

export interface Viewport {
  /** Real part of the center coordinate */
  centerX: number
  /** Imaginary part of the center coordinate */
  centerY: number
  /** Complex-plane height of the viewport (smaller = more zoomed in) */
  scale: number
  /** Maximum iterations per pixel */
  maxIter: number
  /** Active color palette */
  palette: PaletteId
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
