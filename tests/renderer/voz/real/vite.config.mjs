// Empaqueta el banco de pruebas real con la misma configuración de worker que el renderer.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const raiz = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..')
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  resolve: {
    alias: { '@renderer': resolve(raiz, 'src/renderer/src'), '@shared': resolve(raiz, 'src/shared') }
  },
  worker: { format: 'es' },
  build: { outDir: process.env.SALIDA || '/tmp/zenpas-voz-neural-prueba', emptyOutDir: true, target: 'es2022' },
  logLevel: 'warn'
})
