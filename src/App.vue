<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { findBestReferenceOrbit, fixedToNumber, numberToFixed, rescaleFixed } from './renderers/bigfloat'
import type { FractalId, MandelbrotRenderer, PaletteId, RenderStats, RendererBackend, Viewport } from './renderers/types'
import { WebGPUMandelbrotRenderer } from './renderers/webgpu'
import { WorkerPoolMandelbrotRenderer } from './renderers/workerPool'

const FRACTAL_DEFAULTS: Record<FractalId, { centerX: number; centerY: number; scale: number }> = {
  mandelbrot: { centerX: -0.5, centerY: 0, scale: 2.6 },
  'burning-ship': { centerX: -0.4, centerY: -0.5, scale: 3.2 },
  tricorn: { centerX: -0.2, centerY: 0, scale: 3.0 },
  julia: { centerX: 0, centerY: 0, scale: 3.0 },
  celtic: { centerX: -0.4, centerY: 0, scale: 3.0 },
  sierpinski: { centerX: 0, centerY: 0, scale: 1.2 },
}

const DEFAULT_VIEWPORT: Viewport = {
  fractal: 'mandelbrot',
  centerX: -0.5,
  centerY: 0,
  scale: 2.6,
  maxIter: 256,
  palette: 'classic',
}

let fracBits = 64
let centerXFixed = numberToFixed(DEFAULT_VIEWPORT.centerX, fracBits)
let centerYFixed = numberToFixed(DEFAULT_VIEWPORT.centerY, fracBits)
let renderedCenterXFixed = centerXFixed
let renderedCenterYFixed = centerYFixed
let renderedFracBits = fracBits

function ensurePrecision(scale: number) {
  const needed = Math.max(64, Math.ceil(-Math.log2(Math.max(scale, 1e-300))) + 64)
  if (needed > fracBits) {
    centerXFixed = rescaleFixed(centerXFixed, fracBits, needed)
    centerYFixed = rescaleFixed(centerYFixed, fracBits, needed)
    fracBits = needed
  }
}

const canvasRef = ref<HTMLCanvasElement | null>(null)
const viewport = ref<Viewport>({ ...DEFAULT_VIEWPORT })
const renderedViewport = ref<Viewport>({ ...DEFAULT_VIEWPORT })
const autoIter = ref(true)
const hudOpen = ref(
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? !window.matchMedia('(max-width: 640px), (max-height: 500px)').matches
    : true,
)
const isComputing = ref(false)
const webgpuSupported = ref(false)
const preferredBackend = ref<RendererBackend>('webgpu')
const stats = ref<RenderStats>({
  backend: 'workers',
  lastFrameMs: 0,
  width: 0,
  height: 0,
})

let renderer: MandelbrotRenderer | null = null
let rafId: number | null = null
let renderPending = false
let isRendering = false

const zoomLevel = computed(() => {
  const z = DEFAULT_VIEWPORT.scale / viewport.value.scale
  return z >= 1e4 ? z.toExponential(2) : z.toFixed(1)
})

const canvasTransform = computed(() => {
  if (stats.value.backend === 'webgpu') {
    return 'none'
  }
  const r = renderedViewport.value
  const v = viewport.value
  if (r.scale === v.scale && renderedCenterXFixed === centerXFixed && renderedCenterYFixed === centerYFixed) {
    return 'none'
  }
  const h = canvasRef.value?.parentElement?.clientHeight || window.innerHeight || 1
  const s = r.scale / v.scale
  const rCx = rescaleFixed(renderedCenterXFixed, renderedFracBits, fracBits)
  const rCy = rescaleFixed(renderedCenterYFixed, renderedFracBits, fracBits)
  const dx = (fixedToNumber(rCx - centerXFixed, fracBits) / v.scale) * h
  const dy = (fixedToNumber(rCy - centerYFixed, fracBits) / v.scale) * h
  return `translate3d(${dx}px, ${dy}px, 0) scale(${s})`
})

function computeAutoIter(scale: number): number {
  const zoom = DEFAULT_VIEWPORT.scale / scale
  const iter = Math.round(180 + Math.max(0, Math.log2(zoom)) * 45)
  return Math.min(4096, Math.max(128, iter))
}

function scheduleRender() {
  renderPending = true
  if (rafId !== null) return
  rafId = requestAnimationFrame(async () => {
    rafId = null
    if (!renderer || isRendering || !renderPending) return
    renderPending = false
    isRendering = true
    isComputing.value = true
    const target: Viewport = { ...viewport.value }
    const targetCx = centerXFixed
    const targetCy = centerYFixed
    const targetFracBits = fracBits
    if (target.fractal === 'mandelbrot' && target.scale < 1e-4) {
      target.refOrbit = findBestReferenceOrbit(targetCx, targetCy, targetFracBits, target.scale, target.maxIter)
    }
    try {
      const result = await renderer.render(target)
      renderedCenterXFixed = targetCx
      renderedCenterYFixed = targetCy
      renderedFracBits = targetFracBits
      renderedViewport.value = target
      stats.value = result
    } finally {
      isRendering = false
      isComputing.value = renderPending
      if (renderPending) {
        scheduleRender()
      }
    }
  })
}

async function initRenderer(backend: RendererBackend) {
  const canvas = canvasRef.value
  if (!canvas) return

  renderer?.destroy()
  renderer = null

  if (backend === 'webgpu') {
    const gpuRenderer = await WebGPUMandelbrotRenderer.create(canvas)
    if (gpuRenderer) {
      webgpuSupported.value = true
      renderer = gpuRenderer
    } else {
      webgpuSupported.value = false
      preferredBackend.value = 'workers'
      renderer = new WorkerPoolMandelbrotRenderer(canvas)
    }
  } else {
    renderer = new WorkerPoolMandelbrotRenderer(canvas)
  }

  handleResize()
}

function handleResize() {
  const canvas = canvasRef.value
  if (!canvas || !renderer) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.floor(window.innerWidth * dpr)
  const h = Math.floor(window.innerHeight * dpr)
  renderer.resize(w, h)
  scheduleRender()
}

// Pan & Zoom state
const activePointers = new Map<number, { x: number; y: number }>()

function panBy(dx: number, dy: number) {
  const rect = canvasRef.value?.parentElement?.getBoundingClientRect()
  const h = rect?.height || window.innerHeight || 1
  const worldPerPx = viewport.value.scale / h
  centerXFixed -= numberToFixed(dx * worldPerPx, fracBits)
  centerYFixed -= numberToFixed(dy * worldPerPx, fracBits)
  viewport.value.centerX = fixedToNumber(centerXFixed, fracBits)
  viewport.value.centerY = fixedToNumber(centerYFixed, fracBits)
  scheduleRender()
}

function onPointerDown(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  if (activePointers.size >= 2 && zoomAnimId !== null) {
    cancelAnimationFrame(zoomAnimId)
    zoomAnimId = null
    pendingZoomLog = 0
  }
}

function onPointerMove(e: PointerEvent) {
  const prev = activePointers.get(e.pointerId)
  if (!prev) return

  if (activePointers.size === 1) {
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    panBy(dx, dy)
    return
  }

  const entries = Array.from(activePointers.entries())
  const [, p1] = entries[0]!
  const [, p2] = entries[1]!
  const prevMidX = (p1.x + p2.x) / 2
  const prevMidY = (p1.y + p2.y) / 2
  const prevDist = Math.hypot(p2.x - p1.x, p2.y - p1.y)

  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })

  const n1 = activePointers.get(entries[0]![0])!
  const n2 = activePointers.get(entries[1]![0])!
  const newMidX = (n1.x + n2.x) / 2
  const newMidY = (n1.y + n2.y) / 2
  const newDist = Math.hypot(n2.x - n1.x, n2.y - n1.y)

  panBy(newMidX - prevMidX, newMidY - prevMidY)
  if (prevDist > 0 && newDist > 0) {
    zoomAt(newMidX, newMidY, prevDist / newDist)
  }
}

function onPointerUp(e: PointerEvent) {
  if (!activePointers.has(e.pointerId)) return
  activePointers.delete(e.pointerId)
  const target = e.target as HTMLElement
  if (target.hasPointerCapture?.(e.pointerId)) {
    target.releasePointerCapture(e.pointerId)
  }
}

function zoomAt(clientX: number, clientY: number, factor: number) {
  const rect = canvasRef.value?.parentElement?.getBoundingClientRect()
  const left = rect?.left ?? 0
  const top = rect?.top ?? 0
  const w = rect?.width || window.innerWidth || 1
  const h = rect?.height || window.innerHeight || 1
  const aspect = w / h

  const uvX = ((clientX - left) / w - 0.5) * aspect
  const uvY = (clientY - top) / h - 0.5

  const oldScale = viewport.value.scale
  const newScale = Math.min(10, Math.max(1e-300, oldScale * factor))
  ensurePrecision(newScale)

  const shiftScale = oldScale - newScale
  centerXFixed += numberToFixed(uvX * shiftScale, fracBits)
  centerYFixed += numberToFixed(uvY * shiftScale, fracBits)

  viewport.value.scale = newScale
  viewport.value.centerX = fixedToNumber(centerXFixed, fracBits)
  viewport.value.centerY = fixedToNumber(centerYFixed, fracBits)

  if (autoIter.value) {
    viewport.value.maxIter = computeAutoIter(newScale)
  }
  scheduleRender()
}

let zoomAnimId: number | null = null
let pendingZoomLog = 0
let zoomAnchorX = 0
let zoomAnchorY = 0
let lastZoomTime = 0

function stepSmoothZoom(now: number) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastZoomTime) / 1000))
  lastZoomTime = now

  const t = 1 - Math.exp(-dt * 18)
  const stepLog = pendingZoomLog * t
  pendingZoomLog -= stepLog

  zoomAt(zoomAnchorX, zoomAnchorY, Math.exp(stepLog))

  if (Math.abs(pendingZoomLog) > 1e-4) {
    zoomAnimId = requestAnimationFrame(stepSmoothZoom)
  } else {
    if (Math.abs(pendingZoomLog) > 0) {
      zoomAt(zoomAnchorX, zoomAnchorY, Math.exp(pendingZoomLog))
      pendingZoomLog = 0
    }
    zoomAnimId = null
  }
}

function onWheel(e: WheelEvent) {
  e.preventDefault()
  zoomAnchorX = e.clientX
  zoomAnchorY = e.clientY
  pendingZoomLog += e.deltaY * 0.0015
  if (zoomAnimId === null) {
    lastZoomTime = performance.now()
    zoomAnimId = requestAnimationFrame(stepSmoothZoom)
  }
}

function onDblClick(e: MouseEvent) {
  zoomAt(e.clientX, e.clientY, 0.4)
}

function resetView() {
  const def = FRACTAL_DEFAULTS[viewport.value.fractal]
  fracBits = 64
  centerXFixed = numberToFixed(def.centerX, fracBits)
  centerYFixed = numberToFixed(def.centerY, fracBits)
  renderedCenterXFixed = centerXFixed
  renderedCenterYFixed = centerYFixed
  renderedFracBits = fracBits
  viewport.value = {
    ...DEFAULT_VIEWPORT,
    ...def,
    fractal: viewport.value.fractal,
    palette: viewport.value.palette,
  }
  scheduleRender()
}

watch(
  () => viewport.value.fractal,
  () => resetView(),
)

watch(
  () => [viewport.value.maxIter, viewport.value.palette],
  () => scheduleRender(),
)

watch(
  preferredBackend,
  (next) => {
    initRenderer(next)
  },
  { flush: 'post' },
)

onMounted(() => {
  initRenderer(preferredBackend.value)
  window.addEventListener('resize', handleResize)
})

onUnmounted(() => {
  window.removeEventListener('resize', handleResize)
  if (rafId !== null) cancelAnimationFrame(rafId)
  if (zoomAnimId !== null) cancelAnimationFrame(zoomAnimId)
  renderer?.destroy()
})

const fractals: { id: FractalId; label: string }[] = [
  { id: 'mandelbrot', label: 'Mandelbrot' },
  { id: 'burning-ship', label: 'Burning Ship' },
  { id: 'tricorn', label: 'Tricorn' },
  { id: 'julia', label: 'Julia Set' },
  { id: 'celtic', label: 'Celtic' },
  { id: 'sierpinski', label: 'Sierpiński Triangle' },
]

const palettes: { id: PaletteId; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'inferno', label: 'Inferno' },
  { id: 'viridis', label: 'Viridis' },
  { id: 'electric', label: 'Electric' },
  { id: 'grayscale', label: 'Grayscale' },
]
</script>

<template>
  <main class="viewport">
    <canvas
      :key="preferredBackend"
      ref="canvasRef"
      class="canvas"
      :style="{ transform: canvasTransform }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel.passive="false"
      @wheel="onWheel"
      @dblclick="onDblClick"
    />

    <aside class="hud" :class="{ collapsed: !hudOpen }">
      <div class="hud-header">
        <div class="title-row">
          <span class="title">Mandelbrot</span>
          <span
            class="status-dot"
            :class="{ computing: isComputing }"
            role="status"
            :aria-label="isComputing ? 'Computing' : 'Ready'"
            :title="isComputing ? 'Computing' : 'Ready'"
          />
        </div>
        <button
          class="icon-btn"
          type="button"
          @click="hudOpen = !hudOpen"
          :aria-label="hudOpen ? 'Collapse settings' : 'Expand settings'"
          :aria-expanded="hudOpen"
          :title="hudOpen ? 'Collapse' : 'Expand'"
        >
          {{ hudOpen ? '−' : '+' }}
        </button>
      </div>

      <div v-if="hudOpen" class="hud-body">
        <div class="stat-grid">
          <span>Backend</span>
          <span class="mono">{{ stats.backend === 'webgpu' ? 'WebGPU (f32×2)' : 'Web Workers (f64)' }}</span>
          <span>Frame</span>
          <span class="mono">{{ stats.lastFrameMs.toFixed(1) }} ms</span>
          <span>Zoom</span>
          <span class="mono">{{ zoomLevel }}×</span>
          <span>Center</span>
          <span class="mono">{{ viewport.centerX.toFixed(6) }}, {{ viewport.centerY.toFixed(6) }}i</span>
        </div>

        <label class="control">
          <span>Fractal</span>
          <select v-model="viewport.fractal">
            <option v-for="f in fractals" :key="f.id" :value="f.id">{{ f.label }}</option>
          </select>
        </label>

        <label class="control">
          <span>Palette</span>
          <select v-model="viewport.palette">
            <option v-for="p in palettes" :key="p.id" :value="p.id">{{ p.label }}</option>
          </select>
        </label>

        <label class="control">
          <span>Max Iterations ({{ viewport.maxIter }})</span>
          <input
            v-model.number="viewport.maxIter"
            type="range"
            min="64"
            max="4096"
            step="32"
            :disabled="autoIter"
          />
        </label>

        <label class="checkbox-row">
          <input v-model="autoIter" type="checkbox" />
          <span>Auto-adjust iterations on zoom</span>
        </label>

        <label v-if="webgpuSupported" class="control">
          <span>Renderer</span>
          <select v-model="preferredBackend">
            <option value="webgpu">WebGPU</option>
            <option value="workers">Web Workers</option>
          </select>
        </label>

        <div class="actions">
          <button class="btn" @click="resetView">Reset View</button>
        </div>

        <p class="hint">Drag to pan · Scroll, pinch, or double-click to zoom</p>
      </div>
    </aside>
  </main>
</template>

<style scoped>
.viewport {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: #000;
  user-select: none;
}

.canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  touch-action: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  transform-origin: center center;
  will-change: transform;
}

.canvas:active {
  cursor: grabbing;
}

.hud {
  position: fixed;
  top: max(16px, env(safe-area-inset-top, 0px));
  right: max(16px, env(safe-area-inset-right, 0px));
  width: min(280px, calc(100vw - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
  max-height: calc(100dvh - 32px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
  overflow-y: auto;
  padding: 12px 14px;
  border-radius: 12px;
  background: rgba(15, 17, 24, 0.78);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #f0f2f8;
  font-family: system-ui, -apple-system, sans-serif;
  font-size: 13px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45);
}

.hud.collapsed {
  width: auto;
  overflow: visible;
}

.hud-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.title {
  font-weight: 600;
  letter-spacing: 0.02em;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.status-dot {
  display: inline-block;
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #8fe3a8;
  box-shadow: 0 0 6px rgba(143, 227, 168, 0.5);
}

.status-dot.computing {
  background: #ffd166;
  box-shadow: 0 0 6px rgba(255, 209, 102, 0.6);
  animation: pulse 0.9s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.icon-btn {
  position: relative;
  background: rgba(255, 255, 255, 0.1);
  border: none;
  color: inherit;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
}

@media (pointer: coarse) {
  .hud {
    top: max(12px, env(safe-area-inset-top, 0px));
    right: max(12px, env(safe-area-inset-right, 0px));
  }

  .icon-btn {
    width: 32px;
    height: 32px;
  }

  .icon-btn::after {
    content: '';
    position: absolute;
    inset: -6px;
  }

  .control select {
    min-height: 40px;
    font-size: 16px;
  }

  .checkbox-row {
    min-height: 36px;
  }

  .btn {
    min-height: 44px;
  }
}

.hud-body {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.stat-grid {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 10px;
  font-size: 12px;
  color: #b8c0d4;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  text-align: right;
  color: #e6ebf5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.control {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #cdd4e4;
}

.control select,
.control input[type='range'] {
  width: 100%;
}

.control select {
  background: rgba(255, 255, 255, 0.08);
  color: #f0f2f8;
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 6px;
  padding: 5px 8px;
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #cdd4e4;
  cursor: pointer;
}

.actions {
  display: flex;
  gap: 8px;
}

.btn {
  flex: 1;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-weight: 500;
  cursor: pointer;
}

.btn:hover {
  background: rgba(255, 255, 255, 0.18);
}

.hint {
  margin: 0;
  font-size: 11px;
  color: #8f99b3;
  text-align: center;
}
</style>
