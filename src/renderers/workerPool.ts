import type { MandelbrotRenderer, RenderStats, Viewport } from './types'
import type { WorkerRequest, WorkerResponse } from './mandelbrot.worker'

export class WorkerPoolMandelbrotRenderer implements MandelbrotRenderer {
  readonly backend = 'workers' as const

  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private workers: Worker[] = []
  private width = 1
  private height = 1
  private currentJobId = 0

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context')
    }
    this.canvas = canvas
    this.ctx = ctx

    const count = Math.max(2, Math.min(navigator.hardwareConcurrency || 4, 16))
    for (let i = 0; i < count; i++) {
      this.workers.push(
        new Worker(new URL('./mandelbrot.worker.ts', import.meta.url), { type: 'module' }),
      )
    }
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width))
    this.height = Math.max(1, Math.floor(height))
    this.canvas.width = this.width
    this.canvas.height = this.height
  }

  render(viewport: Viewport): Promise<RenderStats> {
    const t0 = performance.now()
    const jobId = ++this.currentJobId
    const width = this.width
    const height = this.height
    const workerCount = this.workers.length
    const stripHeight = Math.ceil(height / workerCount)

    return new Promise<RenderStats>((resolve) => {
      const imageData = this.ctx.createImageData(width, height)
      let completed = 0
      let activeWorkers = 0

      for (let i = 0; i < workerCount; i++) {
        const startY = i * stripHeight
        if (startY >= height) break
        const endY = Math.min(height, startY + stripHeight)
        activeWorkers++

        const worker = this.workers[i]!
        const onMessage = (e: MessageEvent<WorkerResponse>) => {
          if (e.data.jobId !== jobId) return
          worker.removeEventListener('message', onMessage)

          // If a newer job started, still clean up listener but skip drawing stale frame
          if (jobId === this.currentJobId) {
            imageData.data.set(e.data.pixels, e.data.startY * width * 4)
          }

          completed++
          if (completed === activeWorkers) {
            if (jobId === this.currentJobId) {
              this.ctx.putImageData(imageData, 0, 0)
            }
            resolve({
              backend: 'workers',
              lastFrameMs: performance.now() - t0,
              width,
              height,
            })
          }
        }

        worker.addEventListener('message', onMessage)
        const req: WorkerRequest = {
          jobId,
          width,
          height,
          startY,
          endY,
          fractal: viewport.fractal,
          centerX: viewport.centerX,
          centerY: viewport.centerY,
          scale: viewport.scale,
          maxIter: viewport.maxIter,
          palette: viewport.palette,
          refOrbitData: viewport.refOrbit?.data,
          refOrbitLen: viewport.refOrbit?.length,
          refOrbitOffsetX: viewport.refOrbit?.offsetX,
          refOrbitOffsetY: viewport.refOrbit?.offsetY,
        }
        worker.postMessage(req)
      }
    })
  }

  destroy(): void {
    for (const w of this.workers) {
      w.terminate()
    }
    this.workers = []
  }
}
