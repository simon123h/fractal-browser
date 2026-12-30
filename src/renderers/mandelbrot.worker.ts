import type { FractalId, PaletteId } from './types'

export interface WorkerRequest {
  jobId: number
  width: number
  height: number
  startY: number
  endY: number
  fractal: FractalId
  centerX: number
  centerY: number
  scale: number
  maxIter: number
  palette: PaletteId
  refOrbitData?: Float32Array
  refOrbitLen?: number
  refOrbitOffsetX?: number
  refOrbitOffsetY?: number
}

export interface WorkerResponse {
  jobId: number
  startY: number
  endY: number
  pixels: Uint8ClampedArray
}

function paletteColor(t: number, palette: PaletteId): [number, number, number] {
  const x = t - Math.floor(t)
  if (palette === 'inferno') {
    const stops: [number, number, number][] = [
      [5, 3, 20],
      [115, 20, 107],
      [230, 89, 31],
      [250, 235, 140],
    ]
    const idx = x < 0.33 ? 0 : x < 0.66 ? 1 : 2
    const local = idx === 0 ? x / 0.33 : idx === 1 ? (x - 0.33) / 0.33 : (x - 0.66) / 0.34
    const a = stops[idx]!
    const b = stops[idx + 1]!
    return [
      Math.round(a[0] + (b[0] - a[0]) * local),
      Math.round(a[1] + (b[1] - a[1]) * local),
      Math.round(a[2] + (b[2] - a[2]) * local),
    ]
  }
  if (palette === 'viridis') {
    const stops: [number, number, number][] = [
      [66, 3, 84],
      [46, 107, 143],
      [54, 184, 120],
      [252, 232, 38],
    ]
    const idx = x < 0.33 ? 0 : x < 0.66 ? 1 : 2
    const local = idx === 0 ? x / 0.33 : idx === 1 ? (x - 0.33) / 0.33 : (x - 0.66) / 0.34
    const a = stops[idx]!
    const b = stops[idx + 1]!
    return [
      Math.round(a[0] + (b[0] - a[0]) * local),
      Math.round(a[1] + (b[1] - a[1]) * local),
      Math.round(a[2] + (b[2] - a[2]) * local),
    ]
  }
  if (palette === 'electric') {
    const tau = 6.283185307179586
    return [
      Math.round(255 * (0.5 + 0.5 * Math.cos(tau * x))),
      Math.round(255 * (0.5 + 0.5 * Math.cos(tau * (x + 0.33)))),
      Math.round(255 * (0.5 + 0.5 * Math.cos(tau * (x + 0.67)))),
    ]
  }
  if (palette === 'grayscale') {
    const v = Math.round(255 * (0.5 - 0.5 * Math.cos(6.283185307179586 * x)))
    return [v, v, v]
  }
  // classic
  const tau = 6.283185307179586
  return [
    Math.round(255 * (0.5 + 0.5 * Math.cos(tau * x))),
    Math.round(255 * (0.5 + 0.5 * Math.cos(tau * (x + 0.15)))),
    Math.round(255 * (0.5 + 0.5 * Math.cos(tau * (x + 0.35)))),
  ]
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const {
    jobId,
    width,
    height,
    startY,
    endY,
    fractal,
    centerX,
    centerY,
    scale,
    maxIter,
    palette,
    refOrbitData,
    refOrbitLen,
    refOrbitOffsetX = 0,
    refOrbitOffsetY = 0,
  } = e.data
  const rows = endY - startY
  const pixels = new Uint8ClampedArray(width * rows * 4)
  const aspect = width / Math.max(height, 1)
  const usePerturb = Boolean(refOrbitData && refOrbitLen && refOrbitLen > 0)

  let offset = 0
  for (let py = startY; py < endY; py++) {
    const uvY = py / height - 0.5
    const cy = centerY + uvY * scale
    for (let px = 0; px < width; px++) {
      const uvX = (px / width - 0.5) * aspect
      const cx = centerX + uvX * scale

      let iter = 0
      let mag2 = 0

      if (usePerturb && refOrbitData && refOrbitLen) {
        const dcx = uvX - refOrbitOffsetX
        const dcy = uvY - refOrbitOffsetY
        let dzx = 0
        let dzy = 0
        const limit = Math.min(maxIter, refOrbitLen)

        while (iter < limit) {
          const rx = refOrbitData[iter * 2]!
          const ry = refOrbitData[iter * 2 + 1]!
          const dzMag2 = dzx * dzx + dzy * dzy
          const zx = rx + dzx * scale
          const zy = ry + dzy * scale
          mag2 = zx * zx + zy * zy
          if (mag2 > 256 || dzMag2 > 1e12) {
            mag2 = Math.max(mag2, 256)
            break
          }
          const dzx2 = dzx * dzx - dzy * dzy
          const dzy2 = 2 * dzx * dzy
          const newDzx = 2 * (rx * dzx - ry * dzy) + scale * dzx2 + dcx
          const newDzy = 2 * (rx * dzy + ry * dzx) + scale * dzy2 + dcy
          dzx = newDzx
          dzy = newDzy
          iter++
        }

        if (iter >= maxIter || iter >= refOrbitLen) {
          pixels[offset] = 0
          pixels[offset + 1] = 0
          pixels[offset + 2] = 0
          pixels[offset + 3] = 255
        } else {
          const smooth = iter + 1 - Math.log2(Math.log2(Math.max(mag2, 1.0001)) * 0.5)
          const [r, g, b] = paletteColor(smooth * 0.025, palette)
          pixels[offset] = r
          pixels[offset + 1] = g
          pixels[offset + 2] = b
          pixels[offset + 3] = 255
        }
        offset += 4
        continue
      }

      if (fractal === 'sierpinski') {
        const px = cx + 0.5
        const py = 0.4330127 - cy
        let sv = py / 0.8660254
        let su = px - 0.5 * sv
        let sw = 1 - su - sv
        if (su < 0 || sv < 0 || sw < 0) {
          pixels[offset] = 5
          pixels[offset + 1] = 5
          pixels[offset + 2] = 10
          pixels[offset + 3] = 255
          offset += 4
          continue
        }
        const levels = Math.min(maxIter, 52)
        let hole = false
        for (let i = 0; i < levels; i++) {
          if (su < 0.5 && sv < 0.5 && sw < 0.5) {
            hole = true
            iter = i + 1
            break
          }
          if (su >= 0.5) {
            su = 2 * (su - 0.5)
            sv = 2 * sv
            sw = 2 * sw
          } else if (sv >= 0.5) {
            sv = 2 * (sv - 0.5)
            su = 2 * su
            sw = 2 * sw
          } else {
            sw = 2 * (sw - 0.5)
            su = 2 * su
            sv = 2 * sv
          }
        }
        if (!hole) {
          pixels[offset] = 242
          pixels[offset + 1] = 242
          pixels[offset + 2] = 250
          pixels[offset + 3] = 255
        } else {
          const [r, g, b] = paletteColor(iter * 0.12, palette)
          pixels[offset] = r
          pixels[offset + 1] = g
          pixels[offset + 2] = b
          pixels[offset + 3] = 255
        }
        offset += 4
        continue
      }

      // Quick cardioid & period-2 bulb check (Mandelbrot only)
      if (fractal === 'mandelbrot') {
        const q = (cx - 0.25) * (cx - 0.25) + cy * cy
        if (q * (q + (cx - 0.25)) < 0.25 * cy * cy || (cx + 1) * (cx + 1) + cy * cy < 0.0625) {
          pixels[offset] = 0
          pixels[offset + 1] = 0
          pixels[offset + 2] = 0
          pixels[offset + 3] = 255
          offset += 4
          continue
        }
      }

      let zx = fractal === 'julia' ? cx : 0
      let zy = fractal === 'julia' ? cy : 0
      const addX = fractal === 'julia' ? -0.7269 : cx
      const addY = fractal === 'julia' ? 0.1889 : cy

      while (iter < maxIter) {
        const ax = fractal === 'burning-ship' ? Math.abs(zx) : zx
        const ay = fractal === 'burning-ship' ? Math.abs(zy) : zy
        const zx2 = ax * ax
        const zy2 = ay * ay
        mag2 = zx2 + zy2
        if (mag2 > 256) break
        let diff = zx2 - zy2
        if (fractal === 'celtic') diff = Math.abs(diff)
        let twoZxZy = 2 * ax * ay
        if (fractal === 'tricorn') twoZxZy = -twoZxZy
        zx = diff + addX
        zy = twoZxZy + addY
        iter++
      }

      if (iter >= maxIter) {
        pixels[offset] = 0
        pixels[offset + 1] = 0
        pixels[offset + 2] = 0
        pixels[offset + 3] = 255
      } else {
        const smooth = iter + 1 - Math.log2(Math.log2(Math.max(mag2, 1.0001)) * 0.5)
        const [r, g, b] = paletteColor(smooth * 0.025, palette)
        pixels[offset] = r
        pixels[offset + 1] = g
        pixels[offset + 2] = b
        pixels[offset + 3] = 255
      }
      offset += 4
    }
  }

  const response: WorkerResponse = { jobId, startY, endY, pixels }
  self.postMessage(response, { transfer: [pixels.buffer] })
}
