/**
 * Web Worker de la huella vocal: extrae el vector de hablante (x-vector, 512 dimensiones) con
 * WavLM Base+ SV mediante transformers.js, 100 % local.
 *
 * - Clases: `AutoFeatureExtractor` (Wav2Vec2FeatureExtractor: normaliza media/varianza) y
 *   `AutoModelForXVector` (→ `WavLMForXVector`), ambas exportadas por @huggingface/transformers 4.
 * - Dispositivo: WASM con el modelo cuantizado q8 (`onnx/model_quantized.onnx`, ~100 MB).
 *   No usamos WebGPU: el repositorio solo trae fp32 (~4 veces más pesado) y q8, y q8 en WebGPU
 *   no está bien soportado por onnxruntime-web; además una frase de 2–5 s se procesa en WASM en
 *   unas décimas de segundo, en paralelo a Whisper, así que no compensa.
 * - Caché: Cache API del navegador (env.useBrowserCache), igual que Whisper: se descarga una vez.
 */
import { AutoFeatureExtractor, AutoModelForXVector, env, type ProgressInfo } from '@huggingface/transformers'
import { AcumuladorProgreso } from '../mensajesWhisper'
import { usarOrtLocal } from '../ortLocal'
import type { PeticionHuella, RespuestaHuella } from './mensajes'

type Extractor = (audio: Float32Array) => Promise<Record<string, unknown>>
type Modelo = (entradas: Record<string, unknown>) => Promise<{ embeddings?: { data: ArrayLike<number> } }>

const ambito = self as unknown as {
  postMessage(m: RespuestaHuella, transferir?: Transferable[]): void
  onmessage: ((e: MessageEvent<PeticionHuella>) => void) | null
}

env.allowLocalModels = false
env.useBrowserCache = true
usarOrtLocal()

let modeloActual = ''
let cargando: Promise<{ extractor: Extractor; modelo: Modelo }> | null = null
let cola: Promise<unknown> = Promise.resolve()

const enviar = (m: RespuestaHuella, t?: Transferable[]): void => ambito.postMessage(m, t)

function mensajeError(e: unknown): string {
  const m = (e as Error)?.message || String(e)
  if (/fetch|network|Failed to fetch|ENOTFOUND/i.test(m)) return `No se pudo descargar el modelo de reconocimiento de voz (¿sin conexión?): ${m}`
  if (/404|not found/i.test(m)) return `El modelo de reconocimiento de voz no existe en Hugging Face: ${m}`
  return m
}

async function cargar(id: string): Promise<{ extractor: Extractor; modelo: Modelo }> {
  const acumulador = new AcumuladorProgreso()
  let ultimo = 0
  const progreso = (info: ProgressInfo): void => {
    let v: number | null = null
    if (info.status === 'progress_total') v = info.progress / 100
    else if (info.status === 'progress') v = acumulador.actualizar(info.file, info.loaded, info.total)
    else if (info.status === 'done') v = acumulador.terminar(info.file)
    if (v === null) return
    const ahora = Date.now()
    if (ahora - ultimo > 100 || v >= 1) {
      ultimo = ahora
      enviar({ tipo: 'progreso', progreso: Math.min(1, Math.max(0, v)) })
    }
  }
  const extractor = (await AutoFeatureExtractor.from_pretrained(id, { progress_callback: progreso })) as unknown as Extractor
  const modelo = (await AutoModelForXVector.from_pretrained(id, {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: progreso
  })) as unknown as Modelo
  // calentamiento: la primera inferencia real no paga la inicialización de kernels
  try {
    await modelo(await extractor(new Float32Array(16000)))
  } catch {
    /* no crítico */
  }
  return { extractor, modelo }
}

function asegurar(id: string): Promise<{ extractor: Extractor; modelo: Modelo }> {
  if (!cargando || id !== modeloActual) {
    modeloActual = id
    const p = cargar(id)
    cargando = p
    p.then(
      () => cargando === p && enviar({ tipo: 'listo', modelo: id, dispositivo: 'wasm' }),
      (e) => {
        if (cargando !== p) return
        cargando = null
        enviar({ tipo: 'errorCarga', modelo: id, mensaje: mensajeError(e) })
      }
    )
  }
  return cargando
}

ambito.onmessage = (e: MessageEvent<PeticionHuella>): void => {
  const m = e.data
  if (m.tipo === 'cargar') {
    void asegurar(m.modelo).catch(() => undefined)
    return
  }
  if (m.tipo === 'extraer') {
    const id = modeloActual
    cola = cola.then(async () => {
      const inicio = performance.now()
      try {
        if (!id) throw new Error('No hay ningún modelo de reconocimiento de voz cargado.')
        const { extractor, modelo } = await asegurar(id)
        const salida = await modelo(await extractor(m.audio))
        const datos = salida.embeddings?.data
        if (!datos || !datos.length) throw new Error('El modelo no devolvió el vector del hablante.')
        const vector = Float32Array.from(datos)
        enviar({ tipo: 'vector', id: m.id, vector, ms: Math.round(performance.now() - inicio) }, [vector.buffer])
      } catch (err) {
        enviar({ tipo: 'errorExtraccion', id: m.id, mensaje: mensajeError(err) })
      }
    })
  }
}
