# Fractal Browser

[![CI](https://github.com/simon123h/fractal-browser/actions/workflows/ci.yml/badge.svg)](https://github.com/simon123h/fractal-browser/actions/workflows/ci.yml)

Real-time, infinitely zoomable fractal explorer running entirely in the browser, written in TypeScript with a Vue 3 front end.

**Live demo:** <https://simon123h.github.io/fractal-browser/>

## Rendering

- **WebGPU (primary):** Full-screen WGSL fragment shader with emulated double-float (`f32×2`) arithmetic for deep zooms (~10¹⁴×) at full GPU speed.
- **Web Workers (fallback):** Multi-threaded CPU renderer using `navigator.hardwareConcurrency` workers and native `f64` precision on a 2D `<canvas>` for browsers without WebGPU.
- **Smooth coloring:** Continuous escape-time coloring with 5 built-in palettes (`Classic`, `Inferno`, `Viridis`, `Electric`, `Grayscale`) and automatic iteration scaling on zoom.

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build (BASE_PATH=/sub/path/ for GitHub Pages)
npm test           # unit tests (Vitest)
```

## Controls

- **Drag:** Pan around the complex plane
- **Scroll / Double-click:** Zoom in/out toward the cursor
- **HUD:** Switch palettes, adjust max iterations, toggle auto-iterations, or switch between WebGPU and Web Workers
