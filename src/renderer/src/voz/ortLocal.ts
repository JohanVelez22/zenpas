/**
 * Configura transformers.js para cargar el WASM de onnxruntime desde la propia aplicación.
 *
 * Por defecto transformers.js lo descarga de cdn.jsdelivr.net y lo importa como Blob: sin internet
 * (o con un cortafuegos) el reconocimiento de voz no arrancaba. Con la ruta del .wasm fijada,
 * onnxruntime usa su módulo JS embebido y solo lee el binario local.
 */
import { env } from '@huggingface/transformers'
import urlWasmOrt from 'zenpas-ort-wasm?url'
import urlMjsOrt from 'zenpas-ort-mjs?url'

export function usarOrtLocal(): void {
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } } | undefined
  if (!onnx?.wasm) return
  onnx.wasm.wasmPaths = { wasm: new URL(urlWasmOrt, self.location.href).href, mjs: new URL(urlMjsOrt, self.location.href).href }
  // varios hilos si hay SharedArrayBuffer (Zenpas lo activa en Chromium al arrancar): Whisper en un solo
  // hilo tardaba 12 s por frase en un i5 de 12 núcleos; sin SharedArrayBuffer, un hilo evita fallos
  onnx.wasm.numThreads = hilosOrt()
  onnx.wasm.proxy = false
}

/** hilos para onnxruntime: la mitad de los núcleos (máx. 6) si hay memoria compartida, si no 1 */
export function hilosOrt(nucleos = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 1, hayMemoriaCompartida = typeof SharedArrayBuffer !== 'undefined'): number {
  if (!hayMemoriaCompartida) return 1
  return Math.max(1, Math.min(6, Math.floor((nucleos || 2) / 2)))
}
