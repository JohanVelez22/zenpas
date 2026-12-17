import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

/**
 * WASM de onnxruntime-web que usa transformers.js (Whisper y huella de voz). Debe ser la copia que
 * trae transformers (la versión del .wasm tiene que coincidir con la de su JS). Se sirve desde la
 * propia app en lugar de cdn.jsdelivr.net: funciona sin internet y no choca con la CSP.
 */
const ORT_TRANSFORMERS_WASM = [
  'node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
  'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm'
]
  .map((p) => resolve(p))
  .find((p) => existsSync(p))
if (!ORT_TRANSFORMERS_WASM) throw new Error('No se encontró ort-wasm-simd-threaded.asyncify.wasm (¿falta npm install?)')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: {
    resolve: {
      alias: [
        { find: '@renderer', replacement: resolve('src/renderer/src') },
        { find: '@shared', replacement: resolve('src/shared') },
        { find: /^zenpas-ort-wasm(?=\?|$)/, replacement: ORT_TRANSFORMERS_WASM },
        // el .mjs de la misma versión: con varios hilos, onnxruntime arranca sus hilos desde este módulo
        { find: /^zenpas-ort-mjs(?=\?|$)/, replacement: ORT_TRANSFORMERS_WASM.replace(/\.wasm$/, '.mjs') }
      ]
    },
    plugins: [react()],
    worker: { format: 'es' }
  }
})
