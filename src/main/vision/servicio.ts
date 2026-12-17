/**
 * Servicio de visión: envía una imagen + pregunta a un modelo multimodal y devuelve la descripción.
 *
 * Proveedores:
 * - Compatibles con OpenAI (OpenRouter, OmniRoute, OpenAI, Gemini, Groq, LM Studio, personalizado):
 *   `content` con un bloque `image_url` en forma de data URL.
 * - Anthropic: bloque `image` con `source.type = 'base64'`.
 * - Ollama: API nativa `/api/chat` con `images: [base64]` (la URL se deriva quitando `/v1`).
 *
 * Si el proveedor elegido no puede ver imágenes (motor local llama.cpp, modelo sin visión, falta la
 * clave…) se intenta automáticamente Ollama con un modelo de visión instalado; si tampoco hay, se
 * devuelve un error claro que explica qué configurar.
 */
import type { ProviderConfig } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { httpError, isAbortError, networkError, ProviderError } from '../cerebro/errores'
import { joinUrl, requestJson } from '../cerebro/http'
import { needsKey } from '../cerebro/modelos'
import { listOllamaTags, ollamaRoot } from '../cerebro/ollama'
import { ANTHROPIC_DEFAULT_BASE, anthropicHeaders } from '../cerebro/proveedores/anthropic'
import { openAiHeaders } from '../cerebro/proveedores/openai'
import type { FetchLike } from '../cerebro/tipos'
import { ANCHO_MAXIMO_LOCAL, prepararImagen, type ImagenPreparada, type ProcesadorImagen } from './imagen'

export interface VisionService {
  /** Describe una imagen (PNG, JPG, WEBP…) respondiendo a la pregunta. */
  describir(png: Buffer, pregunta: string, signal?: AbortSignal): Promise<string>
  /** Toma un fotograma de la cámara web (lo hace el renderer). */
  capturarCamara(): Promise<Buffer>
  /** Captura la pantalla principal como PNG. */
  capturarPantalla(): Promise<Buffer>
}

export interface VisionDeps {
  settings: SettingsStore
  capturarCamara(): Promise<Buffer>
  capturarPantalla(): Promise<Buffer>
  fetch?: typeof fetch
  /** reducción/conversión de imagen (por defecto nativeImage de Electron) */
  procesarImagen?: ProcesadorImagen
  /** variables de entorno para OLLAMA_HOST (pruebas) */
  env?: NodeJS.ProcessEnv
  /** tiempo máximo por petición en ms (por defecto 120 s; los modelos locales tardan en cargar) */
  timeoutMs?: number
  /** antes de usar un modelo de visión en este equipo: dejarle sitio en la tarjeta gráfica */
  /** true: la GPU es justa y el motor local la necesita después (la visión no se queda cargada) */
  antesDeVisionLocal?(): Promise<boolean | void>
}

export const PROMPT_SISTEMA_VISION = [
  'Eres los ojos de Zenpas, un asistente de voz. Analiza la imagen y responde en español.',
  'Describe con precisión y brevedad lo importante para la pregunta del usuario.',
  'Si hay texto visible relevante, léelo literalmente.',
  'No inventes nada: si algo no se ve con claridad o no está en la imagen, dilo.',
  'No uses Markdown elaborado; la respuesta puede leerse en voz alta.'
].join(' ')

const PREGUNTA_POR_DEFECTO = 'Describe lo que se ve en la imagen.'
const MAX_TOKENS = 1024
const MAX_PREGUNTA = 2000

/** Nombres típicos de modelos con visión (Ollama, LM Studio, OpenRouter…) */
const RE_VISION =
  /(llava|bakllava|qwen3\.5|qwen2\.5-?vl|qwen3-?vl|qwen-?vl|gemma-?3(?![:-]?(1b|270m))|gemma-?4|llama3\.2-vision|llama-?3\.2-?(11|90)b-vision|llama-?4|minicpm-v|moondream|granite3\.2-vision|granite-vision|mistral-small3\.[12]|pixtral|internvl|cogvlm|smolvlm|vision|[-_.]vl\b|-vl-|gpt-4o|gpt-4\.1|gpt-5|claude|gemini)/i

/** Prioridad al elegir un modelo de visión instalado en Ollama (menor = mejor) */
const PRIORIDAD_OLLAMA: RegExp[] = [/qwen3\.5/i, /qwen3-?vl/i, /qwen2\.5-?vl/i, /gemma-?3/i, /llama3\.2-vision/i, /minicpm-v/i, /granite.*vision/i, /mistral-small3/i, /llava/i, /moondream/i]

/** Modelos conocidos sin visión (heurística conservadora) */
const RE_SIN_VISION =
  /(deepseek-(chat|r1|coder|v[23])|gpt-3\.5|o1-mini|o3-mini|llama-3\.[13]-|llama3\.[13]\b|llama-3-|mixtral|qwen-?2\.5-(?!vl)|qwq|whisper|embed|gemma2|gemma-?3[:-]?(1b|270m)|kimi-k2|glm-4\.5(?!v))/i

interface OllamaTag {
  name: string
  details?: { family?: string; families?: string[] | null }
}

/** ¿El nombre/familias de un modelo de Ollama indican visión? */
export function esModeloVisionOllama(tag: OllamaTag): boolean {
  const familias = [...(tag.details?.families ?? []), tag.details?.family ?? ''].map((f) => f.toLowerCase())
  if (familias.some((f) => f === 'clip' || f === 'mllama' || f.includes('vision'))) return true
  return RE_VISION.test(tag.name) && !/embed/i.test(tag.name)
}

/** Elige el mejor modelo de visión entre los instalados en Ollama, o null. */
export function elegirModeloVisionOllama(tags: OllamaTag[]): string | null {
  const candidatos = tags.filter((t) => t && typeof t.name === 'string' && esModeloVisionOllama(t))
  if (!candidatos.length) return null
  const rango = (n: string): number => {
    const i = PRIORIDAD_OLLAMA.findIndex((r) => r.test(n))
    return i === -1 ? PRIORIDAD_OLLAMA.length : i
  }
  return [...candidatos].sort((a, b) => rango(a.name) - rango(b.name))[0]!.name
}

/** Heurística: true si sabemos que el modelo NO admite imágenes. */
export function pareceSinVision(kind: ProviderConfig['kind'], modelo: string): boolean {
  if (kind === 'local') return true
  if (!modelo) return false
  if (RE_VISION.test(modelo)) return false
  if (RE_SIN_VISION.test(modelo)) return true
  // Groq solo tiene visión en modelos concretos (llama-4, *-vision)
  if (kind === 'groq') return true
  return false
}

/** ¿El error del proveedor indica que el modelo no acepta imágenes? */
export function esErrorSinVision(e: unknown): boolean {
  if (!(e instanceof ProviderError)) return false
  if (e.code === 'tools-unsupported') return false
  if (e.status === undefined || ![400, 404, 415, 422, 500].includes(e.status)) return false
  const texto = `${e.detail ?? ''} ${e.message}`
  return /(image|imagen|vision|multimodal|image_url|modalit|content.*(array|type)|unsupported content|no endpoints found that support image)/i.test(texto)
}

export const MENSAJE_CONFIGURAR_VISION =
  'En Ajustes > Visión elige un proveedor con visión, por ejemplo OpenRouter con un modelo gratuito de visión, ' +
  'o instala un modelo local con `ollama pull qwen2.5vl`.'

/** Error de configuración claro cuando no hay ningún modelo capaz de ver. */
export function errorSinVision(motivo: string): ProviderError {
  return new ProviderError('config', `${motivo} ${MENSAJE_CONFIGURAR_VISION}`)
}

interface Destino {
  config: ProviderConfig
  modelo: string
}

/** Motivo por el que el destino principal no sirve y hay que buscar alternativa */
class SinVision extends Error {}

export function createVisionService(deps: VisionDeps): VisionService {
  const fetchFn: FetchLike = (deps.fetch ?? ((input, init) => globalThis.fetch(input, init))) as FetchLike
  const timeoutMs = deps.timeoutMs ?? 120_000
  const env = deps.env ?? process.env

  const proveedorOllama = (): ProviderConfig => {
    const s = deps.settings.get()
    return (
      s.providers.find((p) => p.kind === 'ollama' && p.enabled) ??
      s.providers.find((p) => p.kind === 'ollama') ?? { id: 'ollama', kind: 'ollama', name: 'Ollama', model: '', enabled: true }
    )
  }

  const destinoPrincipal = (): Destino => {
    const s = deps.settings.get()
    const vision = s.vision ?? { providerId: '', model: '', cameraEnabled: true }
    const id = vision.providerId || s.activeProviderId
    const config = deps.settings.getProvider(id) ?? s.providers.find((p) => p.id === id)
    if (!config) throw errorSinVision(`No encuentro el proveedor de visión "${id}".`)
    return { config, modelo: (vision.model || config.model || '').trim() }
  }

  /* ───────────── Peticiones por tipo de proveedor ───────────── */

  const pedirOpenAi = async (config: ProviderConfig, modelo: string, img: ImagenPreparada, pregunta: string, signal?: AbortSignal): Promise<string> => {
    const base = config.baseUrl
    if (!base) throw new ProviderError('config', `Falta la URL base de ${config.name}. Revísala en Ajustes.`)
    const apiKey = deps.settings.getApiKey(config.id)
    const proveedor = { kind: config.kind, name: config.name }
    const cuerpo = {
      model: modelo,
      messages: [
        { role: 'system', content: PROMPT_SISTEMA_VISION },
        {
          role: 'user',
          content: [
            { type: 'text', text: pregunta },
            { type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.datos.toString('base64')}` } }
          ]
        }
      ],
      max_tokens: MAX_TOKENS,
      temperature: 0.2,
      stream: false
    }
    const r = await requestJson<{ choices?: { message?: { content?: unknown } }[] }>(joinUrl(base, 'chat/completions'), {
      method: 'POST',
      fetch: fetchFn,
      headers: openAiHeaders(config, apiKey),
      body: cuerpo,
      provider: proveedor,
      model: modelo,
      signal,
      timeoutMs
    })
    return textoDeContenido(r.choices?.[0]?.message?.content)
  }

  const pedirAnthropic = async (config: ProviderConfig, modelo: string, img: ImagenPreparada, pregunta: string, signal?: AbortSignal): Promise<string> => {
    const apiKey = deps.settings.getApiKey(config.id)
    const cuerpo = {
      model: modelo,
      max_tokens: MAX_TOKENS,
      temperature: 0.2,
      system: PROMPT_SISTEMA_VISION,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: img.mime, data: img.datos.toString('base64') } },
            { type: 'text', text: pregunta }
          ]
        }
      ]
    }
    const r = await requestJson<{ content?: { type?: string; text?: string }[] }>(joinUrl(config.baseUrl || ANTHROPIC_DEFAULT_BASE, 'messages'), {
      method: 'POST',
      fetch: fetchFn,
      headers: anthropicHeaders(apiKey),
      body: cuerpo,
      provider: { kind: config.kind, name: config.name },
      model: modelo,
      signal,
      timeoutMs
    })
    return (r.content ?? [])
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
      .trim()
  }

  let soltarTrasVision = false
  const pedirOllama = async (config: ProviderConfig, modelo: string, img: ImagenPreparada, pregunta: string, signal?: AbortSignal): Promise<string> => {
    const raiz = ollamaRoot(config.baseUrl, env)
    const cuerpo: Record<string, unknown> = {
      model: modelo,
      stream: false,
      // sin «pensar» (qwen3-vl razonaba un minuto antes de describir) y cargado 10 min por si preguntas otra vez
      think: false,
      // con una GPU de 6 GB y el motor local como cerebro, el modelo de visión se descarga al terminar:
      // si se quedaba 10 min, el cerebro se recargaba medio en la CPU y cada respuesta tardaba más (13 s → colgado)
      keep_alive: soltarTrasVision ? 0 : '10m',
      options: { temperature: 0.2, num_predict: 600 },
      messages: [
        { role: 'system', content: PROMPT_SISTEMA_VISION },
        { role: 'user', content: pregunta, images: [img.datos.toString('base64')] }
      ]
    }
    const pedir = (body: Record<string, unknown>): Promise<{ message?: { content?: string } }> =>
      requestJson<{ message?: { content?: string } }>(`${raiz}/api/chat`, {
        method: 'POST',
        fetch: fetchFn,
        body,
        provider: { kind: 'ollama', name: config.name || 'Ollama' },
        model: modelo,
        signal,
        // la primera carga de un modelo de visión puede tardar bastante
        timeoutMs: Math.max(timeoutMs, 180_000)
      })
    let r: { message?: { content?: string } }
    try {
      r = await pedir(cuerpo)
    } catch (e) {
      // Ollama antiguos o modelos sin razonamiento pueden rechazar «think»: se repite sin él
      if (signal?.aborted || !/think/i.test(e instanceof Error ? e.message : String(e))) throw e
      const { think: _sinThink, ...resto } = cuerpo
      r = await pedir(resto)
    }
    return (r.message?.content ?? '').trim()
  }

  /** Modelos instalados en Ollama, o null si Ollama no responde. */
  const tagsOllama = async (config: ProviderConfig, signal?: AbortSignal): Promise<OllamaTag[] | null> => {
    try {
      return await listOllamaTags(ollamaRoot(config.baseUrl, env), fetchFn, signal)
    } catch (e) {
      if (signal?.aborted) throw new ProviderError('aborted', 'Análisis de imagen cancelado.', { cause: e })
      return null
    }
  }

  /** Modelo para un servidor OpenAI local sin modelo elegido: el primero con nombre de visión. */
  const autoModeloOpenAi = async (config: ProviderConfig, signal?: AbortSignal): Promise<string | null> => {
    if (!config.baseUrl) return null
    try {
      const r = await requestJson<{ data?: { id?: string }[] }>(joinUrl(config.baseUrl, 'models'), {
        fetch: fetchFn,
        headers: openAiHeaders(config, deps.settings.getApiKey(config.id)),
        provider: { kind: config.kind, name: config.name },
        signal,
        timeoutMs: 10_000
      })
      return (r.data ?? []).map((m) => m?.id ?? '').find((id) => id && RE_VISION.test(id)) ?? null
    } catch (e) {
      if (isAbortError(e)) throw e
      return null
    }
  }

  /** Intenta el destino principal. Lanza SinVision si conviene probar la alternativa de Ollama. */
  const intentarPrincipal = async (destino: Destino, img: ImagenPreparada, pregunta: string, signal?: AbortSignal): Promise<string> => {
    const { config } = destino
    let modelo = destino.modelo
    if (config.kind === 'local') throw new SinVision(`El motor local incluido (${config.name}) no puede ver imágenes.`)

    if (config.kind === 'ollama') {
      const tags = await tagsOllama(config, signal)
      if (tags === null) throw networkError(Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }), config)
      const elegido = tags.find((t) => t.name === modelo)
      if (!modelo || !elegido || !esModeloVisionOllama(elegido)) {
        // si el usuario eligió expresamente un modelo de visión que no aparece, lo respetamos
        const explicito = deps.settings.get().vision?.model
        if (explicito && modelo === explicito && !elegido) {
          return await pedirOllama(config, modelo, img, pregunta, signal)
        }
        const auto = elegirModeloVisionOllama(tags)
        if (!auto) {
          throw errorSinVision(
            modelo
              ? `El modelo "${modelo}" de Ollama no tiene visión y no hay ningún modelo de visión instalado.`
              : 'Ollama no tiene ningún modelo de visión instalado.'
          )
        }
        modelo = auto
      }
      return await pedirOllama(config, modelo, img, pregunta, signal)
    }

    if (needsKey(config) && !deps.settings.getApiKey(config.id)) {
      throw new SinVision(`Falta la clave API de ${config.name}.`)
    }
    if (!modelo && (config.kind === 'lmstudio' || config.kind === 'omniroute' || config.kind === 'custom')) {
      modelo = (await autoModeloOpenAi(config, signal)) ?? ''
    }
    if (!modelo) throw new SinVision(`${config.name} no tiene ningún modelo de visión seleccionado.`)
    if (pareceSinVision(config.kind, modelo)) throw new SinVision(`El modelo "${modelo}" de ${config.name} no admite imágenes.`)

    try {
      if (config.kind === 'anthropic') return await pedirAnthropic(config, modelo, img, pregunta, signal)
      return await pedirOpenAi(config, modelo, img, pregunta, signal)
    } catch (e) {
      if (esErrorSinVision(e)) throw new SinVision(`El modelo "${modelo}" de ${config.name} no admite imágenes.`)
      throw e
    }
  }

  /** Alternativa automática: Ollama con un modelo de visión instalado. */
  const intentarOllama = async (motivo: string, img: ImagenPreparada, pregunta: string, signal?: AbortSignal): Promise<string> => {
    const config = proveedorOllama()
    const tags = await tagsOllama(config, signal)
    const modelo = tags ? elegirModeloVisionOllama(tags) : null
    if (!modelo) throw errorSinVision(motivo)
    try {
      return await pedirOllama(config, modelo, img, pregunta, signal)
    } catch (e) {
      if (isAbortError(e)) throw e
      const detalle = e instanceof Error ? e.message : String(e)
      throw errorSinVision(`${motivo} Probé con Ollama (${modelo}) y también falló: ${detalle}`)
    }
  }

  /** Alternativa en la nube: proveedores con clave guardada y un modelo que admite imágenes (null si ninguno sirve). */
  const intentarNube = async (excluir: string, img: ImagenPreparada, pregunta: string, signal?: AbortSignal): Promise<string | null> => {
    const ORDEN: ProviderConfig['kind'][] = ['gemini', 'openai', 'anthropic', 'openrouter']
    const candidatos = deps.settings
      .get()
      .providers.filter((p) => p.id !== excluir && ORDEN.includes(p.kind) && p.model && !pareceSinVision(p.kind, p.model) && deps.settings.getApiKey(p.id))
      .sort((a, b) => ORDEN.indexOf(a.kind) - ORDEN.indexOf(b.kind))
    for (const config of candidatos) {
      try {
        const texto = await intentarPrincipal({ config, modelo: config.model }, img, pregunta, signal)
        if (texto) {
          console.info(`[zenpas] visión: respondió ${config.name} (${config.model})`)
          return texto
        }
      } catch (e) {
        if (signal?.aborted || isAbortError(e)) throw e
        console.warn(`[zenpas] visión: ${config.name} falló: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return null
  }

  return {
    capturarCamara: () => deps.capturarCamara(),
    capturarPantalla: () => deps.capturarPantalla(),

    async describir(png, pregunta, signal) {
      if (signal?.aborted) throw new ProviderError('aborted', 'Análisis de imagen cancelado.')
      const q = (String(pregunta ?? '').trim() || PREGUNTA_POR_DEFECTO).slice(0, MAX_PREGUNTA)
      const destino = destinoPrincipal()
      // con un modelo local (Ollama, LM Studio o el motor local, que pasa a Ollama) la imagen va más
      // pequeña: cada píxel de más son tokens que la GPU de un portátil tarda en procesar
      const local = ['local', 'ollama', 'lmstudio'].includes(destino.config.kind)
      const img = prepararImagen(png, deps.procesarImagen, local ? ANCHO_MAXIMO_LOCAL : undefined)
      soltarTrasVision = local ? (await deps.antesDeVisionLocal?.().catch(() => false)) === true : false
      let texto: string
      try {
        texto = await intentarPrincipal(destino, img, q, signal)
      } catch (e) {
        if (!(e instanceof SinVision)) {
          if (signal?.aborted || isAbortError(e)) throw new ProviderError('aborted', 'Análisis de imagen cancelado.', { cause: e })
          if (e instanceof ProviderError) throw e
          throw httpLikeError(e, destino.config)
        }
        try {
          texto = await intentarOllama(e.message, img, q, signal)
        } catch (e2) {
          if (signal?.aborted || isAbortError(e2)) throw e2
          // sin Ollama con visión: cualquier proveedor en la nube con clave guardada que pueda ver
          const nube = await intentarNube(destino.config.id, img, q, signal)
          if (nube === null) throw e2
          texto = nube
        }
      }
      if (!texto) throw new ProviderError('unknown', 'El modelo de visión no devolvió ninguna descripción. Inténtalo de nuevo.')
      return texto
    }
  }
}

/** El contenido de OpenAI puede ser texto o una lista de partes. */
function textoDeContenido(c: unknown): string {
  if (typeof c === 'string') return c.trim()
  if (Array.isArray(c)) {
    return c
      .map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
      .join('')
      .trim()
  }
  return ''
}

function httpLikeError(e: unknown, config: ProviderConfig): ProviderError {
  if (e instanceof ProviderError) return e
  if (e && typeof e === 'object' && typeof (e as { status?: unknown }).status === 'number') {
    return httpError((e as { status: number }).status, String((e as { message?: unknown }).message ?? ''), config)
  }
  return networkError(e, config)
}
