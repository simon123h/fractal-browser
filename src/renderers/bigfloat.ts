/**
 * Fixed-point BigInt arithmetic for arbitrary-precision Mandelbrot reference orbits.
 * A value x is represented as `bigint` scaled by 2^fracBits.
 */

export function numberToFixed(x: number, fracBits: number): bigint {
  if (x === 0) return 0n
  const sign = x < 0 ? -1n : 1n
  const abs = Math.abs(x)
  // Split into integer and fractional parts
  const intPart = Math.floor(abs)
  const fracPart = abs - intPart
  // 53 bits of precision from IEEE-754 double
  const scale53 = 2 ** 53
  const frac53 = BigInt(Math.round(fracPart * scale53))
  const shift = BigInt(fracBits)
  const intScaled = BigInt(intPart) << shift
  const fracScaled = fracBits >= 53 ? frac53 << BigInt(fracBits - 53) : frac53 >> BigInt(53 - fracBits)
  return sign * (intScaled + fracScaled)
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
}

export function computeReferenceOrbit(
  cx: bigint,
  cy: bigint,
  fracBits: number,
  maxIter: number,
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

  return { data, length: len }
}
