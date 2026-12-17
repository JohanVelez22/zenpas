/**
 * Web Worker de reconocimiento de voz con Whisper (transformers.js), 100 % local.
 * Usa WebGPU si hay adaptador; si no (o si falla), WASM. Los modelos se guardan en la
 * Cache API del navegador, así que solo se descargan la primera vez.
 */
import { hilosOrt, usarOrtLocal } from './ortLocal'
import { env, pipeline, type ProgressInfo } from '@huggingface/transformers'
import { AcumuladorProgreso, idiomaWhisper, type PeticionWhisper, type RespuestaWhisper } from './mensajesWhisper'

type Dispositivo = 'webgpu' | 'wasm'
type Transcriptor = (audio: Float32Array, opciones?: Record<string, unknown>) => Promise<unknown>

const ambito = self as unknown as {
  postMessage(m: RespuestaWhisper): void
  onmessage: ((e: MessageEvent<PeticionWhisper>) => void) | null
}

env.allowLocalModels = false
env.useBrowserCache = true
usarOrtLocal()

/** WebGPU desactivado (ver cargar) */
const USAR_WEBGPU = false
/** tope de tokens: una orden de voz no pasa de unas decenas; evita bucles de alucinación lentos */
const MAX_TOKENS = 128

let modeloActual = ''
let cargando: Promise<{ asr: Transcriptor; dispositivo: Dispositivo }> | null = null
/** cola: el pipeline no admite llamadas simultáneas */
let cola: Promise<unknown> = Promise.resolve()

const enviar = (m: RespuestaWhisper): void => ambito.postMessage(m)

async function hayWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return Boolean(await gpu.requestAdapter())
  } catch {
    return false
  }
}

async function crear(modelo: string, dispositivo: Dispositivo): Promise<Transcriptor> {
  const acumulador = new AcumuladorProgreso()
  let ultimoEnvio = 0
  const progreso = (info: ProgressInfo): void => {
    let valor: number | null = null
    if (info.status === 'progress_total') valor = info.progress / 100
    else if (info.status === 'progress') valor = acumulador.actualizar(info.file, info.loaded, info.total)
    else if (info.status === 'done') valor = acumulador.terminar(info.file)
    if (valor === null) return
    const ahora = Date.now()
    if (ahora - ultimoEnvio > 100 || valor >= 1) {
      ultimoEnvio = ahora
      enviar({ tipo: 'progreso', progreso: Math.min(1, Math.max(0, valor)) })
    }
  }
  const dtype =
    dispositivo === 'webgpu'
      ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
      : { encoder_model: 'q8', decoder_model_merged: 'q8' }
  const asr = await pipeline('automatic-speech-recognition', modelo, {
    device: dispositivo,
    dtype: dtype as never,
    progress_callback: progreso
  })
  return asr as unknown as Transcriptor
}

async function cargar(modelo: string): Promise<{ asr: Transcriptor; dispositivo: Dispositivo }> {
  // WASM siempre: en Windows, WebGPU dentro de Electron depende del controlador de la gráfica y en
  // algunos equipos se quedaba colgado sin dar error (Zenpas se quedaba en «escuchando»). Whisper base
  // cuantizado en WASM transcribe una orden de voz en 1–3 s en un procesador normal.
  let dispositivo: Dispositivo = USAR_WEBGPU && (await hayWebGpu()) ? 'webgpu' : 'wasm'
  let asr: Transcriptor
  try {
    asr = await crear(modelo, dispositivo)
  } catch (e) {
    if (dispositivo !== 'webgpu') throw e
    console.warn('[zenpas] WebGPU falló, se usa WASM', e)
    dispositivo = 'wasm'
    asr = await crear(modelo, dispositivo)
  }
  // calentamiento: compila sombreadores/kernels para que la primera frase real sea rápida
  try {
    await asr(new Float32Array(16000), { ...opcionesGeneracion(modelo, 'es'), max_new_tokens: 4 })
  } catch {
    /* no crítico */
  }
  return { asr, dispositivo }
}

function opcionesGeneracion(modelo: string, idioma: string): Record<string, unknown> {
  const soloIngles = /\.en$/i.test(modelo)
  const op: Record<string, unknown> = { return_timestamps: false, max_new_tokens: MAX_TOKENS }
  if (!soloIngles) {
    op['task'] = 'transcribe'
    const lang = idiomaWhisper(idioma)
    if (lang) op['language'] = lang
  }
  return op
}

function mensajeError(e: unknown): string {
  const m = (e as Error)?.message || String(e)
  if (/fetch|network|Failed to fetch|ENOTFOUND/i.test(m))
    return `No se pudo descargar el modelo de voz (¿sin conexión?): ${m}`
  if (/404|not found/i.test(m)) return `El modelo de voz no existe en Hugging Face: ${m}`
  return m
}

function asegurarModelo(modelo: string): Promise<{ asr: Transcriptor; dispositivo: Dispositivo }> {
  if (!cargando || modelo !== modeloActual) {
    modeloActual = modelo
    const p = cargar(modelo)
    cargando = p
    p.then(
      ({ dispositivo }) => {
        if (cargando === p) enviar({ tipo: 'listo', modelo, dispositivo, hilos: hilosOrt() })
      },
      (e) => {
        if (cargando === p) {
          cargando = null
          enviar({ tipo: 'errorCarga', modelo, mensaje: mensajeError(e) })
        }
      }
    )
  }
  return cargando
}

ambito.onmessage = (e: MessageEvent<PeticionWhisper>): void => {
  const m = e.data
  if (m.tipo === 'cargar') {
    void asegurarModelo(m.modelo).catch(() => undefined)
    return
  }
  if (m.tipo === 'transcribir') {
    const modelo = modeloActual
    cola = cola.then(async () => {
      const inicio = performance.now()
      try {
        if (!modelo) throw new Error('No hay ningún modelo de voz cargado.')
        const { asr } = await asegurarModelo(modelo)
        const salida = (await asr(m.audio, {
          ...opcionesGeneracion(modelo, m.idioma),
          ...(m.maxTokens && m.maxTokens > 0 ? { max_new_tokens: Math.min(MAX_TOKENS, Math.round(m.maxTokens)) } : {}),
          ...(m.audio.length > 30 * 16000 ? { chunk_length_s: 30, stride_length_s: 5 } : {})
        })) as { text?: string } | { text?: string }[]
        const texto = (Array.isArray(salida) ? salida.map((s) => s.text ?? '').join(' ') : salida.text ?? '').trim()
        enviar({ tipo: 'resultado', id: m.id, texto, ms: Math.round(performance.now() - inicio) })
      } catch (err) {
        enviar({ tipo: 'errorTranscripcion', id: m.id, mensaje: mensajeError(err) })
      }
    })
  }
}
