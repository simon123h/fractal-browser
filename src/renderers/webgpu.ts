/// <reference types="@webgpu/types" />
import { computeReferenceOrbit, numberToFixed } from './bigfloat'
import type { FractalId, MandelbrotRenderer, PaletteId, RenderStats, Viewport } from './types'

const FRACTAL_INDEX: Record<FractalId, number> = {
  mandelbrot: 0,
  'burning-ship': 1,
  tricorn: 2,
  julia: 3,
  celtic: 4,
  sierpinski: 5,
}

const PALETTE_INDEX: Record<PaletteId, number> = {
  classic: 0,
  inferno: 1,
  viridis: 2,
  electric: 3,
  grayscale: 4,
}

const SHADER_WGSL = /* wgsl */ `
struct Uniforms {
  centerX: vec2<f32>,
  centerY: vec2<f32>,
  scale: vec2<f32>,
  resolution: vec2<f32>,
  maxIter: u32,
  palette: u32,
  usePerturb: u32,
  orbitLen: u32,
  fractal: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<uniform> refOrbit: array<vec4<f32>, 2048>;
@group(0) @binding(2) var<storage, read_write> glitch: array<atomic<u32>, 3>;

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VertexOut {
  // Full-screen triangle
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  var out: VertexOut;
  out.pos = vec4<f32>(positions[idx], 0.0, 1.0);
  return out;
}

// Double-float (hi, lo) arithmetic for deep zoom (~10^14) on f32-only GPUs
fn two_sum(a: f32, b: f32) -> vec2<f32> {
  let s = a + b;
  let v = s - a;
  let e = (a - (s - v)) + (b - v);
  return vec2<f32>(s, e);
}

fn df_add(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let s = two_sum(a.x, b.x);
  let t = a.y + b.y;
  let c = two_sum(s.x, s.y + t);
  return c;
}

fn df_sub(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return df_add(a, vec2<f32>(-b.x, -b.y));
}

fn two_prod(a: f32, b: f32) -> vec2<f32> {
  let p = a * b;
  // Veltkamp split (12-bit) for exact f32 product error without fma
  let c = 4097.0;
  let a_c = c * a;
  let a_hi = a_c - (a_c - a);
  let a_lo = a - a_hi;
  let b_c = c * b;
  let b_hi = b_c - (b_c - b);
  let b_lo = b - b_hi;
  let err = ((a_hi * b_hi - p) + a_hi * b_lo + a_lo * b_hi) + a_lo * b_lo;
  return vec2<f32>(p, err);
}

fn df_mul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let p = two_prod(a.x, b.x);
  let e = p.y + a.x * b.y + a.y * b.x;
  return two_sum(p.x, e);
}

fn df_mul_f(a: vec2<f32>, b: f32) -> vec2<f32> {
  let p = two_prod(a.x, b);
  return two_sum(p.x, p.y + a.y * b);
}

fn palette_color(t: f32, id: u32) -> vec3<f32> {
  let x = fract(t);
  if (id == 1u) {
    // Inferno-inspired
    let c0 = vec3<f32>(0.02, 0.01, 0.08);
    let c1 = vec3<f32>(0.45, 0.08, 0.42);
    let c2 = vec3<f32>(0.90, 0.35, 0.12);
    let c3 = vec3<f32>(0.98, 0.92, 0.55);
    if (x < 0.33) { return mix(c0, c1, x / 0.33); }
    if (x < 0.66) { return mix(c1, c2, (x - 0.33) / 0.33); }
    return mix(c2, c3, (x - 0.66) / 0.34);
  }
  if (id == 2u) {
    // Viridis-inspired
    let c0 = vec3<f32>(0.26, 0.01, 0.33);
    let c1 = vec3<f32>(0.18, 0.42, 0.56);
    let c2 = vec3<f32>(0.21, 0.72, 0.47);
    let c3 = vec3<f32>(0.99, 0.91, 0.15);
    if (x < 0.33) { return mix(c0, c1, x / 0.33); }
    if (x < 0.66) { return mix(c1, c2, (x - 0.33) / 0.33); }
    return mix(c2, c3, (x - 0.66) / 0.34);
  }
  if (id == 3u) {
    // Electric
    return 0.5 + 0.5 * cos(6.2831853 * (x + vec3<f32>(0.0, 0.33, 0.67)));
  }
  if (id == 4u) {
    // Grayscale
    let v = 0.5 - 0.5 * cos(6.2831853 * x);
    return vec3<f32>(v, v, v);
  }
  // Classic
  return 0.5 + 0.5 * cos(6.2831853 * (x + vec3<f32>(0.0, 0.15, 0.35)));
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let aspect = u.resolution.x / max(u.resolution.y, 1.0);
  let uv_x = (in.pos.x / u.resolution.x - 0.5) * aspect;
  let uv_y = (in.pos.y / u.resolution.y - 0.5);

  var iter: u32 = 0u;
  var mag2: f32 = 0.0;

  if (u.usePerturb == 1u) {
    let dcx = uv_x - u.centerX.x;
    let dcy = uv_y - u.centerY.x;
    var dzx: f32 = 0.0;
    var dzy: f32 = 0.0;
    let sc = u.scale.x;
    let limit = min(u.maxIter, u.orbitLen);

    var glitched = false;
    for (var i: u32 = 0u; i < limit; i = i + 1u) {
      let packed = refOrbit[i >> 1u];
      let ref_z = select(packed.xy, packed.zw, (i & 1u) == 1u);
      let ref_mag2 = ref_z.x * ref_z.x + ref_z.y * ref_z.y;
      let dz_mag2 = dzx * dzx + dzy * dzy;
      if (sc > 0.0) {
        let zx = ref_z.x + dzx * sc;
        let zy = ref_z.y + dzy * sc;
        mag2 = zx * zx + zy * zy;
        if (ref_mag2 > 1e-12 && mag2 < 1e-6 * ref_mag2) {
          glitched = true;
          break;
        }
      } else {
        mag2 = ref_mag2;
      }
      if (mag2 > 256.0 || dz_mag2 > 1e12) {
        mag2 = max(mag2, 256.0);
        break;
      }
      let dzx2 = dzx * dzx - dzy * dzy;
      let dzy2 = 2.0 * dzx * dzy;
      let new_dzx = 2.0 * (ref_z.x * dzx - ref_z.y * dzy) + sc * dzx2 + dcx;
      let new_dzy = 2.0 * (ref_z.x * dzy + ref_z.y * dzx) + sc * dzy2 + dcy;
      dzx = new_dzx;
      dzy = new_dzy;
      iter = iter + 1u;
    }

    if (glitched || (iter >= u.orbitLen && u.orbitLen < u.maxIter)) {
      if (atomicCompareExchangeWeak(&glitch[0], 0u, 1u).exchanged) {
        atomicStore(&glitch[1], bitcast<u32>(uv_x));
        atomicStore(&glitch[2], bitcast<u32>(uv_y));
      }
      return vec4<f32>(0.0, 0.0, 0.0, 0.0);
    }

    if (iter >= u.maxIter) {
      return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }
    let smooth_iter = f32(iter) + 1.0 - log2(log2(max(mag2, 1.0001)) * 0.5);
    let color = palette_color(smooth_iter * 0.025, u.palette);
    return vec4<f32>(color, 1.0);
  }

  let cx = df_add(u.centerX, df_mul_f(u.scale, uv_x));
  let cy = df_add(u.centerY, df_mul_f(u.scale, uv_y));

  if (u.fractal == 5u) {
    let px = (cx.x + cx.y) + 0.5;
    let py = 0.4330127 - (cy.x + cy.y);
    var sv = py / 0.8660254;
    var su = px - 0.5 * sv;
    var sw = 1.0 - su - sv;
    if (su < 0.0 || sv < 0.0 || sw < 0.0) {
      return vec4<f32>(0.02, 0.02, 0.04, 1.0);
    }
    let levels = min(u.maxIter, 48u);
    var hole = false;
    for (var i: u32 = 0u; i < levels; i = i + 1u) {
      if (su < 0.5 && sv < 0.5 && sw < 0.5) {
        hole = true;
        iter = i + 1u;
        break;
      }
      if (su >= 0.5) {
        su = 2.0 * (su - 0.5);
        sv = 2.0 * sv;
        sw = 2.0 * sw;
      } else if (sv >= 0.5) {
        sv = 2.0 * (sv - 0.5);
        su = 2.0 * su;
        sw = 2.0 * sw;
      } else {
        sw = 2.0 * (sw - 0.5);
        su = 2.0 * su;
        sv = 2.0 * sv;
      }
    }
    if (!hole) {
      return vec4<f32>(0.95, 0.95, 0.98, 1.0);
    }
    let color = palette_color(f32(iter) * 0.12, u.palette);
    return vec4<f32>(color, 1.0);
  }

  // Quick cardioid & period-2 bulb check (Mandelbrot only)
  if (u.fractal == 0u) {
    let cx_f = cx.x + cx.y;
    let cy_f = cy.x + cy.y;
    let q = (cx_f - 0.25) * (cx_f - 0.25) + cy_f * cy_f;
    if (q * (q + (cx_f - 0.25)) < 0.25 * cy_f * cy_f) {
      return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }
    if ((cx_f + 1.0) * (cx_f + 1.0) + cy_f * cy_f < 0.0625) {
      return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }
  }

  var zx = select(vec2<f32>(0.0, 0.0), cx, u.fractal == 3u);
  var zy = select(vec2<f32>(0.0, 0.0), cy, u.fractal == 3u);
  let jc_x = vec2<f32>(-0.7269, 0.0);
  let jc_y = vec2<f32>(0.1889, 0.0);
  let add_x = select(cx, jc_x, u.fractal == 3u);
  let add_y = select(cy, jc_y, u.fractal == 3u);

  for (var i: u32 = 0u; i < u.maxIter; i = i + 1u) {
    var ax = zx;
    var ay = zy;
    if (u.fractal == 1u) {
      if (ax.x < 0.0) { ax = vec2<f32>(-ax.x, -ax.y); }
      if (ay.x < 0.0) { ay = vec2<f32>(-ay.x, -ay.y); }
    }
    let zx2 = df_mul(ax, ax);
    let zy2 = df_mul(ay, ay);
    mag2 = (zx2.x + zx2.y) + (zy2.x + zy2.y);
    if (mag2 > 256.0) {
      break;
    }
    var diff = df_sub(zx2, zy2);
    if (u.fractal == 4u && diff.x < 0.0) {
      diff = vec2<f32>(-diff.x, -diff.y);
    }
    var two_zx_zy = df_mul_f(df_mul(ax, ay), 2.0);
    if (u.fractal == 2u) {
      two_zx_zy = vec2<f32>(-two_zx_zy.x, -two_zx_zy.y);
    }
    zx = df_add(diff, add_x);
    zy = df_add(two_zx_zy, add_y);
    iter = iter + 1u;
  }

  if (iter >= u.maxIter) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  let smooth_iter = f32(iter) + 1.0 - log2(log2(max(mag2, 1.0001)) * 0.5);
  let color = palette_color(smooth_iter * 0.025, u.palette);
  return vec4<f32>(color, 1.0);
}
`

function split64(val: number): [number, number] {
  const hi = Math.fround(val)
  const lo = Math.fround(val - hi)
  return [hi, lo]
}

export class WebGPUMandelbrotRenderer implements MandelbrotRenderer {
  readonly backend = 'webgpu' as const

  private canvas: HTMLCanvasElement
  private context: GPUCanvasContext
  private device: GPUDevice
  private pipeline: GPURenderPipeline
  private blendPipeline: GPURenderPipeline
  private uniformBuffer: GPUBuffer
  private orbitBuffer: GPUBuffer
  private glitchBuffer: GPUBuffer
  private glitchReadBuffer: GPUBuffer
  private bindGroup: GPUBindGroup
  private format: GPUTextureFormat
  private width = 1
  private height = 1

  private constructor(
    canvas: HTMLCanvasElement,
    context: GPUCanvasContext,
    device: GPUDevice,
    format: GPUTextureFormat,
  ) {
    this.canvas = canvas
    this.context = context
    this.device = device
    this.format = format

    const shaderModule = device.createShaderModule({ code: SHADER_WGSL })

    this.uniformBuffer = device.createBuffer({
      size: 64, // 4x vec2<f32> (32) + 8x u32 (32)
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    // Pre-allocate uniform buffer for up to 4096 reference orbit points (2048 * vec4<f32> = 32KB)
    this.orbitBuffer = device.createBuffer({
      size: 2048 * 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    // 12-byte glitch counter + sample (uv_x, uv_y)
    this.glitchBuffer = device.createBuffer({
      size: 12,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    })
    this.glitchReadBuffer = device.createBuffer({
      size: 12,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })

    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'storage' },
        },
      ],
    })

    this.bindGroup = device.createBindGroup({
      layout: bindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
        { binding: 1, resource: { buffer: this.orbitBuffer } },
        { binding: 2, resource: { buffer: this.glitchBuffer } },
      ],
    })

    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] })

    this.pipeline = device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module: shaderModule,
        entryPoint: 'vs_main',
      },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_main',
        targets: [{ format }],
      },
      primitive: { topology: 'triangle-list' },
    })

    this.blendPipeline = device.createRenderPipeline({
      layout: pipelineLayout,
      vertex: {
        module: shaderModule,
        entryPoint: 'vs_main',
      },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'one-minus-dst-alpha', dstFactor: 'dst-alpha', operation: 'add' },
              alpha: { srcFactor: 'one-minus-dst-alpha', dstFactor: 'dst-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })
  }

  static async create(canvas: HTMLCanvasElement): Promise<WebGPUMandelbrotRenderer | null> {
    if (!('gpu' in navigator) || !navigator.gpu) return null
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return null
    const device = await adapter.requestDevice()
    const context = canvas.getContext('webgpu')
    if (!context) return null

    const format = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: 'opaque' })
    return new WebGPUMandelbrotRenderer(canvas, context, device, format)
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width))
    this.height = Math.max(1, Math.floor(height))
    this.canvas.width = this.width
    this.canvas.height = this.height
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
    })
  }

  async render(viewport: Viewport): Promise<RenderStats> {
    const t0 = performance.now()

    const buf = new ArrayBuffer(64)
    const f32 = new Float32Array(buf)
    const u32 = new Uint32Array(buf)

    const [cxHi, cxLo] = viewport.refOrbit ? [viewport.refOrbit.offsetX, 0] : split64(viewport.centerX)
    const [cyHi, cyLo] = viewport.refOrbit ? [viewport.refOrbit.offsetY, 0] : split64(viewport.centerY)
    const [scHi, scLo] = split64(viewport.scale)

    f32[0] = cxHi
    f32[1] = cxLo
    f32[2] = cyHi
    f32[3] = cyLo
    f32[4] = scHi
    f32[5] = scLo
    f32[6] = this.width
    f32[7] = this.height
    u32[8] = viewport.maxIter
    u32[9] = PALETTE_INDEX[viewport.palette]
    u32[10] = viewport.refOrbit ? 1 : 0
    u32[11] = viewport.refOrbit ? viewport.refOrbit.length : 0
    u32[12] = FRACTAL_INDEX[viewport.fractal]

    this.device.queue.writeBuffer(this.uniformBuffer, 0, buf)
    if (viewport.refOrbit) {
      const byteLen = Math.min(viewport.refOrbit.length * 8, 4096 * 8)
      this.device.queue.writeBuffer(this.orbitBuffer, 0, viewport.refOrbit.data.buffer, 0, byteLen)
    }

    const zeroGlitch = new Uint32Array([0, 0, 0])
    this.device.queue.writeBuffer(this.glitchBuffer, 0, zeroGlitch)

    const encoder = this.device.createCommandEncoder()
    const texture = this.context.getCurrentTexture()
    const view = texture.createView()
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    })
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.bindGroup)
    pass.draw(3)
    pass.end()

    if (viewport.refOrbit) {
      encoder.copyBufferToBuffer(this.glitchBuffer, 0, this.glitchReadBuffer, 0, 12)
    }

    this.device.queue.submit([encoder.finish()])
    await this.device.queue.onSubmittedWorkDone()

    // Up to 2 secondary glitch-repair passes
    if (viewport.refOrbit) {
      for (let extraPass = 0; extraPass < 2; extraPass++) {
        await this.glitchReadBuffer.mapAsync(GPUMapMode.READ)
        const mapped = new Uint32Array(this.glitchReadBuffer.getMappedRange())
        const hasGlitch = mapped[0] !== 0
        const f32View = new Float32Array(mapped.buffer)
        const glitchUvX = f32View[1]!
        const glitchUvY = f32View[2]!
        this.glitchReadBuffer.unmap()

        if (!hasGlitch) break

        const fracBits = Math.max(64, Math.ceil(-Math.log2(Math.max(viewport.scale, 1e-300))) + 64)
        const pcx = numberToFixed(viewport.centerX, fracBits) + numberToFixed(glitchUvX * viewport.scale, fracBits)
        const pcy = numberToFixed(viewport.centerY, fracBits) + numberToFixed(glitchUvY * viewport.scale, fracBits)
        const secondaryOrbit = computeReferenceOrbit(pcx, pcy, fracBits, viewport.maxIter, glitchUvX, glitchUvY)

        f32[0] = secondaryOrbit.offsetX
        f32[2] = secondaryOrbit.offsetY
        u32[11] = secondaryOrbit.length
        this.device.queue.writeBuffer(this.uniformBuffer, 0, buf)
        this.device.queue.writeBuffer(
          this.orbitBuffer,
          0,
          secondaryOrbit.data.buffer,
          0,
          Math.min(secondaryOrbit.length * 8, 4096 * 8),
        )
        this.device.queue.writeBuffer(this.glitchBuffer, 0, zeroGlitch)

        const enc2 = this.device.createCommandEncoder()
        const pass2 = enc2.beginRenderPass({
          colorAttachments: [
            {
              view: this.context.getCurrentTexture().createView(),
              loadOp: 'load',
              storeOp: 'store',
            },
          ],
        })
        pass2.setPipeline(this.blendPipeline)
        pass2.setBindGroup(0, this.bindGroup)
        pass2.draw(3)
        pass2.end()
        enc2.copyBufferToBuffer(this.glitchBuffer, 0, this.glitchReadBuffer, 0, 12)
        this.device.queue.submit([enc2.finish()])
        await this.device.queue.onSubmittedWorkDone()
      }
    }

    return {
      backend: 'webgpu',
      lastFrameMs: performance.now() - t0,
      width: this.width,
      height: this.height,
    }
  }

  destroy(): void {
    this.uniformBuffer.destroy()
    this.orbitBuffer.destroy()
    this.glitchBuffer.destroy()
    this.glitchReadBuffer.destroy()
    this.device.destroy()
  }
}
