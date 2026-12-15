/**
 * Fixed-point BigInt arithmetic for arbitrary-precision Mandelbrot reference orbits.
 * A value x is represented as `bigint` scaled by 2^fracBits.
 */

export function numberToFixed(x: number, fracBits: number): bigint {
  if (x === 0) return 0n
  const sign = x < 0 ? -1n : 1n
  const abs = Math.abs(x)
  const exp = Math.floor(Math.log2(abs))
  // Scale abs into [2^52, 2^53) so all 53 mantissa bits are preserved as an integer
  const mantissa = BigInt(Math.round(abs * 2 ** (52 - exp)))
  const shift = fracBits + exp - 52
  const scaled = shift >= 0 ? mantissa << BigInt(shift) : mantissa >> BigInt(-shift)
  return sign * scaled
}

export function fixedToNumber(x: bigint, fracBits: number): number {
  if (x === 0n) return 0
  const sign = x < 0n ? -1 : 1
  const abs = x < 0n ? -x : x
  const shift = fracBits - 53
  if (shift >= 0) {
    const top = abs >> BigInt(shift)
    return sign * Number(top) * 2 ** -53
  }
  return sign * Number(abs) * 2 ** -fracBits
}

export function rescaleFixed(x: bigint, oldFracBits: number, newFracBits: number): bigint {
  if (oldFracBits === newFracBits) return x
  if (newFracBits > oldFracBits) {
    return x << BigInt(newFracBits - oldFracBits)
  }
  return x >> BigInt(oldFracBits - newFracBits)
}

export function mulFixed(a: bigint, b: bigint, fracBits: number): bigint {
  return (a * b) >> BigInt(fracBits)
}

export interface ReferenceOrbit {
  /** Interleaved (Zx, Zy) pairs in f32 */
  data: Float32Array
  /** Number of valid iterations before escape (up to maxIter) */
  length: number
  /** Normalized offset from viewport center in scale units */
  offsetX: number
  offsetY: number
}

export function computeReferenceOrbit(
  cx: bigint,
  cy: bigint,
  fracBits: number,
  maxIter: number,
  offsetX = 0,
  offsetY = 0,
): ReferenceOrbit {
  const data = new Float32Array(maxIter * 2)
  const four = 4n << BigInt(fracBits)

  let zx = 0n
  let zy = 0n
  let len = 0

  for (let i = 0; i < maxIter; i++) {
    const zxF = fixedToNumber(zx, fracBits)
    const zyF = fixedToNumber(zy, fracBits)
    data[i * 2] = zxF
    data[i * 2 + 1] = zyF
    len = i + 1

    const zx2 = mulFixed(zx, zx, fracBits)
    const zy2 = mulFixed(zy, zy, fracBits)
    if (zx2 + zy2 > four) {
      break
    }

    const twoZxZy = mulFixed(zx, zy, fracBits) << 1n
    zx = zx2 - zy2 + cx
    zy = twoZxZy + cy
  }

  return { data, length: len, offsetX, offsetY }
}

const PROBE_OFFSETS: [number, number][] = [
  [-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2],
  [0, -0.2], [0, 0.2], [-0.2, 0], [0.2, 0],
  [-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4],
  [-0.4, 0], [0.4, 0], [0, -0.4], [0, 0.4],
  [-0.1, -0.3], [0.1, 0.3], [-0.3, 0.1], [0.3, -0.1],
]

function computeReferenceOrbitF64(
  cx: number,
  cy: number,
  maxIter: number,
  offsetX = 0,
  offsetY = 0,
): ReferenceOrbit {
  const data = new Float32Array(maxIter * 2)
  let zx = 0
  let zy = 0
  let len = 0
  for (let i = 0; i < maxIter; i++) {
    data[i * 2] = zx
    data[i * 2 + 1] = zy
    len = i + 1
    const zx2 = zx * zx
    const zy2 = zy * zy
    if (zx2 + zy2 > 4) break
    zy = 2 * zx * zy + cy
    zx = zx2 - zy2 + cx
  }
  return { data, length: len, offsetX, offsetY }
}

export function findBestReferenceOrbit(
  cx: bigint,
  cy: bigint,
  fracBits: number,
  scale: number,
  maxIter: number,
): ReferenceOrbit {
  if (scale >= 1e-13) {
    const cxF = fixedToNumber(cx, fracBits)
    const cyF = fixedToNumber(cy, fracBits)
    let best = computeReferenceOrbitF64(cxF, cyF, maxIter, 0, 0)
    if (best.length >= maxIter) return best
    for (const [ox, oy] of PROBE_OFFSETS) {
      const candidate = computeReferenceOrbitF64(cxF + ox * scale, cyF + oy * scale, maxIter, ox, oy)
      if (candidate.length > best.length) {
        best = candidate
        if (best.length >= maxIter) break
      }
    }
    return best
  }

  let best = computeReferenceOrbit(cx, cy, fracBits, maxIter, 0, 0)
  if (best.length >= maxIter) return best

  for (const [ox, oy] of PROBE_OFFSETS) {
    const pcx = cx + numberToFixed(ox * scale, fracBits)
    const pcy = cy + numberToFixed(oy * scale, fracBits)
    const candidate = computeReferenceOrbit(pcx, pcy, fracBits, maxIter, ox, oy)
    if (candidate.length > best.length) {
      best = candidate
      if (best.length >= maxIter) break
    }
  }
  return best
}
