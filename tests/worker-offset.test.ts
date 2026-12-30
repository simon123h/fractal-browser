import { describe, expect, it, vi } from 'vitest'
import { computeReferenceOrbit, numberToFixed } from '../src/renderers/bigfloat'
import type { WorkerRequest, WorkerResponse } from '../src/renderers/mandelbrot.worker'

describe('mandelbrot.worker reference orbit offset', () => {
  it('centers perturbation rendering correctly when refOrbitOffset is non-zero', async () => {
    let posted: WorkerResponse | undefined
    const mockSelf = {
      onmessage: null as ((e: MessageEvent<WorkerRequest>) => void) | null,
      postMessage: (msg: WorkerResponse) => {
        posted = msg
      },
    }
    vi.stubGlobal('self', mockSelf)

    try {
      await import('../src/renderers/mandelbrot.worker')
      expect(mockSelf.onmessage).toBeTypeOf('function')

      const width = 9
      const height = 9
      const centerX = -0.75
      const centerY = 0.1
      const scale = 1e-5
      const maxIter = 128
      const fracBits = 64

      const renderWithOffset = (offsetX: number, offsetY: number): Uint8ClampedArray => {
        posted = undefined
        const orbit = computeReferenceOrbit(
          numberToFixed(centerX + offsetX * scale, fracBits),
          numberToFixed(centerY + offsetY * scale, fracBits),
          fracBits,
          maxIter,
          offsetX,
          offsetY,
        )
        mockSelf.onmessage!({
          data: {
            jobId: 1,
            width,
            height,
            startY: 0,
            endY: height,
            fractal: 'mandelbrot',
            centerX,
            centerY,
            scale,
            maxIter,
            palette: 'classic',
            refOrbitData: orbit.data,
            refOrbitLen: orbit.length,
            refOrbitOffsetX: orbit.offsetX,
            refOrbitOffsetY: orbit.offsetY,
          },
        } as MessageEvent<WorkerRequest>)
        if (!posted) throw new Error('worker did not post a response')
        return posted.pixels
      }

      const centered = renderWithOffset(0, 0)
      const shifted = renderWithOffset(0.2, -0.2)

      // Compare the center pixel (4, 4)
      const centerIdx = (4 * width + 4) * 4
      expect(Array.from(shifted.slice(centerIdx, centerIdx + 4))).toEqual(
        Array.from(centered.slice(centerIdx, centerIdx + 4)),
      )
      // Also confirm full image matches closely (exact match at this shallow scale)
      expect(shifted).toEqual(centered)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
