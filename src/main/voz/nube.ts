/**
 * Voz en la nube (proceso principal: aquí están las claves, nunca viajan a la interfaz).
 *  - Transcripción: OpenAI (gpt-4o-mini-transcribe, con respaldo whisper-1) o Groq (whisper-large-v3-turbo).
 *  - Síntesis: OpenAI TTS (gpt-4o-mini-tts, mp3), ElevenLabs (eleven_multilingual_v2, mp3), Azure AI Speech,
 *    Gemini TTS (con la clave del proveedor Gemini; tono por frase) o Google Cloud Chirp 3 HD.
 */
import type { SettingsStore } from '../contratos'

export interface CloudVoice {
  transcribe(audio: ArrayBuffer, mime: string): Promise<string>
  synthesize(text: string): Promise<ArrayBuffer>
}

const OPENAI_URL = 'https://api.openai.com/v1'
const GROQ_URL = 'https://api.groq.com/openai/v1'
const ELEVENLABS_URL = 'https://api.elevenlabs.io/v1'
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta'
const GOOGLE_TTS_URL = 'https://texttospeech.googleapis.com/v1'
/** Gemini 3.8 TTS (API de interacciones); si la cuenta no lo tiene, el modelo anterior por generateContent */
const MODELO_GEMINI_TTS = 'gemini-3.8-flash-tts'
const MODELO_GEMINI_TTS_RESPALDO = 'gemini-2.5-flash-preview-tts'

/** Voces prediseñadas de Gemini TTS (todas hablan español). */
export const VOCES_GEMINI = [
  'Charon', 'Orus', 'Puck', 'Fenrir', 'Iapetus', 'Algieba', 'Umbriel', 'Enceladus', 'Kore', 'Aoede', 'Leda', 'Zephyr',
  'Autonoe', 'Callirrhoe', 'Despina', 'Erinome', 'Achernar', 'Gacrux', 'Sulafat', 'Vindemiatrix', 'Achird', 'Algenib',
  'Alnilam', 'Laomedeia', 'Pulcherrima', 'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Zubenelgenubi'
] as const

const MODELO_OPENAI_STT = 'gpt-4o-mini-transcribe'
const MODELO_OPENAI_STT_RESPALDO = 'whisper-1'
const MODELO_GROQ_STT = 'whisper-large-v3-turbo'
const MODELO_OPENAI_TTS = 'gpt-4o-mini-tts'
const MODELO_ELEVENLABS = 'eleven_multilingual_v2'

/** Voces válidas del endpoint /audio/speech de OpenAI. */
export const VOCES_OPENAI = [
  'alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar'
] as const
/** Voz prediseñada de ElevenLabs (multilingüe) usada si no se configuró un id. */
export const VOZ_ELEVENLABS_PREDETERMINADA = 'JBFqnCBsd6RMkjVDRZzb'

/** límite de tamaño de archivo de los endpoints de transcripción (25 MB) */
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const MAX_TEXTO_OPENAI = 4096
const MAX_TEXTO_ELEVENLABS = 5000
const TIEMPO_STT_MS = 60_000
const TIEMPO_TTS_MS = 60_000

const EXTENSIONES: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac'
}

export function extensionPara(mime: string): string {
  const base = (mime || '').split(';')[0]!.trim().toLowerCase()
  return EXTENSIONES[base] ?? 'wav'
}

/** Idioma ISO-639-1 para la API ("es-MX" → "es"), o undefined si es automático. */
function idiomaIso(idioma: string): string | undefined {
  const base = (idioma || '').trim().toLowerCase().split(/[-_]/)[0]
  return base && base !== 'auto' && /^[a-z]{2}$/.test(base) ? base : undefined
}

/** Extrae un mensaje legible del cuerpo de error de la API. */
async function leerError(res: Response): Promise<string> {
  let cuerpo = ''
  try {
    cuerpo = await res.text()
  } catch {
    /* sin cuerpo */
  }
  try {
    const j = JSON.parse(cuerpo) as {
      error?: { message?: string } | string
      detail?: { message?: string } | string
      message?: string
    }
    const e = j.error ?? j.detail
    const m = typeof e === 'string' ? e : e?.message ?? j.message
    if (m) return m
  } catch {
    /* no era JSON */
  }
  return cuerpo.slice(0, 300) || res.statusText || 'sin detalles'
}

/**
 * ¿El servicio dice que la cuenta se quedó sin saldo o créditos? (p. ej. ElevenLabs gratis:
 * 401 «quota_exceeded»). No es un fallo pasajero: seguir intentándolo deja a Zenpas sin voz.
 */
export function esSinSaldo(status: number, detalle: string): boolean {
  if (status === 402) return true
  if (status !== 401 && status !== 403 && status !== 429) return false
  return /quota|credit|insufficient|balance|payment|billing|exceed|saldo|cr[eé]dito/i.test(detalle)
}

function errorHttp(servicio: string, status: number, detalle: string): Error & { sinSaldo?: boolean } {
  if (esSinSaldo(status, detalle)) {
    return Object.assign(new Error(`${servicio} se quedó sin créditos (${status}).`), { sinSaldo: true })
  }
  let pista = ''
  if (status === 401 || status === 403) pista = ' Revisa la clave API en Ajustes.'
  else if (status === 429) pista = ' Has superado el límite de uso o te quedaste sin saldo; espera un poco o revisa tu cuenta.'
  else if (status >= 500) pista = ' El servicio tiene problemas; inténtalo más tarde.'
  return new Error(`${servicio} respondió ${status}: ${detalle}.${pista}`)
}

async function pedir(servicio: string, url: string, init: RequestInit, tiempoMs: number): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(tiempoMs) })
  } catch (e) {
    const err = e as Error
    if (err.name === 'TimeoutError' || err.name === 'AbortError')
      throw new Error(`${servicio} no respondió a tiempo (${Math.round(tiempoMs / 1000)} s).`)
    throw new Error(`No se pudo conectar con ${servicio}: ${err.message}. ¿Hay conexión a Internet?`)
  }
}

const sinBarraFinal = (u: string): string => u.replace(/\/+$/, '')

export function createCloudVoice(settings: SettingsStore): CloudVoice {
  const urlProveedor = (id: 'openai' | 'groq', predeterminada: string): string =>
    sinBarraFinal(settings.getProvider(id)?.baseUrl || predeterminada)

  async function transcribirCon(
    servicio: string,
    base: string,
    clave: string,
    modelo: string,
    audio: Uint8Array<ArrayBuffer>,
    mime: string
  ): Promise<{ ok: true; texto: string } | { ok: false; status: number; detalle: string }> {
    const form = new FormData()
    const tipo = (mime || 'audio/wav').split(';')[0]!.trim() || 'audio/wav'
    form.append('file', new Blob([audio], { type: tipo }), `voz.${extensionPara(mime)}`)
    form.append('model', modelo)
    form.append('response_format', 'json')
    const idioma = idiomaIso(settings.get().voice.language || settings.get().language)
    if (idioma) form.append('language', idioma)
    form.append('temperature', '0')
    const res = await pedir(
      servicio,
      `${base}/audio/transcriptions`,
      { method: 'POST', headers: { Authorization: `Bearer ${clave}` }, body: form },
      TIEMPO_STT_MS
    )
    if (!res.ok) return { ok: false, status: res.status, detalle: await leerError(res) }
    const datos = (await res.json().catch(() => null)) as { text?: unknown } | null
    if (!datos || typeof datos.text !== 'string') throw new Error(`${servicio} devolvió una respuesta de transcripción inesperada.`)
    return { ok: true, texto: datos.text.trim() }
  }

  async function transcribe(audio: ArrayBuffer, mime: string): Promise<string> {
    const bytes = aBytes(audio)
    if (bytes.byteLength === 0) throw new Error('El audio a transcribir está vacío.')
    if (bytes.byteLength > MAX_AUDIO_BYTES) throw new Error('El audio es demasiado largo para transcribirlo en la nube (máx. 25 MB).')

    const motor = settings.get().voice.sttEngine
    const claveOpenai = settings.getApiKey('openai')
    const claveGroq = settings.getApiKey('groq')

    let usarGroq = motor === 'groq-whisper'
    if (motor === 'whisper-local') usarGroq = !claveOpenai && Boolean(claveGroq)

    if (usarGroq) {
      if (!claveGroq) throw new Error('Falta la clave API de Groq para transcribir. Añádela en Ajustes › Proveedores › Groq.')
      const r = await transcribirCon('Groq', urlProveedor('groq', GROQ_URL), claveGroq, MODELO_GROQ_STT, bytes, mime)
      if (!r.ok) throw errorHttp('Groq', r.status, r.detalle)
      return r.texto
    }

    if (!claveOpenai) throw new Error('Falta la clave API de OpenAI para transcribir. Añádela en Ajustes › Proveedores › OpenAI.')
    const base = urlProveedor('openai', OPENAI_URL)
    const r = await transcribirCon('OpenAI', base, claveOpenai, MODELO_OPENAI_STT, bytes, mime)
    if (r.ok) return r.texto
    // cuentas/endpoints sin acceso al modelo nuevo → whisper-1
    if (r.status === 400 || r.status === 403 || r.status === 404) {
      const r2 = await transcribirCon('OpenAI', base, claveOpenai, MODELO_OPENAI_STT_RESPALDO, bytes, mime)
      if (r2.ok) return r2.texto
      throw errorHttp('OpenAI', r2.status, r2.detalle)
    }
    throw errorHttp('OpenAI', r.status, r.detalle)
  }

  /**
   * Si la voz en la nube se queda sin créditos, Zenpas pasa a la voz neural local (natural y sin
   * internet) y lo guarda, para no fallar en cada respuesta. El usuario puede volver en Ajustes › Voz.
   */
  async function synthesize(text: string): Promise<ArrayBuffer> {
    try {
      return await sintetizar(text)
    } catch (e) {
      const motor = settings.get().voice.ttsEngine
      if ((e as { sinSaldo?: boolean }).sinSaldo && motor !== 'neural-local' && motor !== 'sistema') {
        settings.update({ voice: { ...settings.get().voice, ttsEngine: 'neural-local' } })
        throw new Error(`${(e as Error).message} Desde ahora uso la voz neural local, natural y sin internet; puedes volver en Ajustes › Voz.`)
      }
      throw e
    }
  }

  async function sintetizar(text: string): Promise<ArrayBuffer> {
    const texto = (text ?? '').trim()
    if (!texto) throw new Error('No hay texto que leer.')
    const voz = settings.get().voice
    const motor = voz.ttsEngine

    if (motor === 'openai') {
      const clave = settings.getApiKey('openai')
      if (!clave) throw new Error('Falta la clave API de OpenAI para la voz. Añádela en Ajustes › Proveedores › OpenAI.')
      const nombre = (voz.ttsVoice || '').trim().toLowerCase()
      const vozOpenai = (VOCES_OPENAI as readonly string[]).includes(nombre) ? nombre : 'alloy'
      const res = await pedir(
        'OpenAI',
        `${urlProveedor('openai', OPENAI_URL)}/audio/speech`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: MODELO_OPENAI_TTS,
            voice: vozOpenai,
            input: texto.slice(0, MAX_TEXTO_OPENAI),
            response_format: 'mp3',
            speed: Math.min(4, Math.max(0.25, voz.ttsRate || 1)),
            instructions: `Habla en ${idiomaIso(voz.language) === 'en' ? 'inglés' : 'español'} con tono natural, cálido y seguro, como un asistente personal elegante.`
          })
        },
        TIEMPO_TTS_MS
      )
      if (!res.ok) throw errorHttp('OpenAI', res.status, await leerError(res))
      return comprobarAudio('OpenAI', await res.arrayBuffer())
    }

    if (motor === 'propio') {
      const propio = (voz.customTts ?? []).find((m) => m.id === voz.customTtsId) ?? voz.customTts?.[0]
      if (!propio || !/^https?:\/\//i.test(propio.baseUrl || '')) throw new Error('Configura tu motor de voz propio en Ajustes › Voz (dirección del servicio).')
      const clave = settings.getSecret(`tts-propio:${propio.id}`)
      const res = await pedir(
        propio.nombre || 'Motor propio',
        `${sinBarraFinal(propio.baseUrl)}/audio/speech`,
        {
          method: 'POST',
          headers: { ...(clave ? { Authorization: `Bearer ${clave}` } : {}), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: propio.modelo || 'tts-1',
            voice: propio.voz || 'alloy',
            input: texto.slice(0, MAX_TEXTO_OPENAI),
            response_format: 'mp3',
            speed: Math.min(4, Math.max(0.25, voz.ttsRate || 1))
          })
        },
        TIEMPO_TTS_MS
      )
      if (!res.ok) throw errorHttp(propio.nombre || 'Motor propio', res.status, await leerError(res))
      return comprobarAudio(propio.nombre || 'Motor propio', await res.arrayBuffer())
    }

    if (motor === 'elevenlabs') {
      const clave = settings.getSecret('elevenlabs')
      if (!clave) throw new Error('Falta la clave de ElevenLabs. Añádela en Ajustes › Voz.')
      const id = (voz.ttsVoice || '').trim()
      const vozId = /^[A-Za-z0-9]{15,40}$/.test(id) ? id : VOZ_ELEVENLABS_PREDETERMINADA
      // sin idioma fijo, el modelo multilingüe adivina por frase y en frases cortas se equivoca
      // (acentúa en portugués o italiano): se usa el idioma de la app y, si es automático, español
      const idioma = idiomaIso(voz.language) ?? idiomaIso(settings.get().language) ?? 'es'
      const res = await pedir(
        'ElevenLabs',
        `${ELEVENLABS_URL}/text-to-speech/${encodeURIComponent(vozId)}?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: { 'xi-api-key': clave, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
          body: JSON.stringify({
            text: texto.slice(0, MAX_TEXTO_ELEVENLABS),
            model_id: MODELO_ELEVENLABS,
            ...(idioma ? { language_code: idioma } : {}),
            voice_settings: { stability: 0.5, similarity_boost: 0.75 }
          })
        },
        TIEMPO_TTS_MS
      )
      if (!res.ok) {
        const detalle = await leerError(res)
        if (res.status === 404) throw new Error(`ElevenLabs no encontró la voz "${vozId}". Revisa el id de voz en Ajustes › Voz.`)
        throw errorHttp('ElevenLabs', res.status, detalle)
      }
      return comprobarAudio('ElevenLabs', await res.arrayBuffer())
    }

    if (motor === 'azure') {
      const clave = settings.getSecret('azure-speech')
      if (!clave) throw new Error('Falta la clave de Azure AI Speech. Añádela en Ajustes › Voz.')
      const region = (voz.azureRegion || 'eastus').trim().toLowerCase()
      if (!/^[a-z0-9]{3,30}$/.test(region)) throw new Error(`La región de Azure «${region}» no es válida (por ejemplo: eastus, westeurope).`)
      const nombre = (voz.azureVoice || '').trim()
      // «es-CO-SalomeNeural», voces HD «es-MX-Ximena:DragonHDLatestNeural» y «es-MX-Alejo:MAI-Voice-2»
      const vozAzure = /^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9]+(?:Neural|:[A-Za-z0-9-]+)$/.test(nombre) ? nombre : 'es-CO-SalomeNeural'
      const res = await pedir(
        'Azure',
        `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
        {
          method: 'POST',
          headers: {
            'Ocp-Apim-Subscription-Key': clave,
            'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
            'User-Agent': 'Zenpas'
          },
          body: ssmlAzure(texto.slice(0, MAX_TEXTO_AZURE), vozAzure, voz.ttsRate || 1)
        },
        TIEMPO_TTS_MS
      )
      if (!res.ok) {
        const detalle = await leerError(res)
        if (res.status === 401) throw new Error('Azure rechazó la clave de AI Speech (401). Revisa la clave y la región en Ajustes › Voz.')
        throw errorHttp('Azure', res.status, detalle)
      }
      return comprobarAudio('Azure', await res.arrayBuffer())
    }

    if (motor === 'gemini') {
      const clave = settings.getApiKey('gemini')
      if (!clave) throw new Error('Falta la clave API de Gemini para la voz. Añádela en Ajustes › Cerebro › Google Gemini (es gratis en aistudio.google.com).')
      const nombre = (voz.geminiVoice || '').trim()
      const vozGemini = (VOCES_GEMINI as readonly string[]).includes(nombre) ? nombre : 'Charon'
      const frase = texto.slice(0, MAX_TEXTO_GEMINI)
      const estilo = `${estiloGemini(frase, voz.ttsRate || 1)}${(idiomaIso(voz.language) ?? idiomaIso(settings.get().language) ?? 'es') === 'es' ? ', en español latinoamericano, respetando cada tilde y la acentuación correcta de cada palabra' : ''}`
      const cabeceras = { 'x-goog-api-key': clave, 'Content-Type': 'application/json' }
      let res = await pedir(
        'Gemini',
        `${GEMINI_URL}/interactions`,
        {
          method: 'POST',
          headers: cabeceras,
          body: JSON.stringify({
            model: MODELO_GEMINI_TTS,
            input: [{ type: 'user_input', content: [{ type: 'text', text: frase, annotations: [{ type: 'speech_metadata', style: estilo }] }] }],
            response_format: { type: 'audio' },
            generation_config: { speech_config: [{ voice: vozGemini }] }
          })
        },
        TIEMPO_TTS_MS
      )
      if (res.status === 400 || res.status === 404) {
        // cuenta o región sin Gemini 3.8 TTS: el modelo anterior, por generateContent
        res = await pedir(
          'Gemini',
          `${GEMINI_URL}/models/${MODELO_GEMINI_TTS_RESPALDO}:generateContent`,
          {
            method: 'POST',
            headers: cabeceras,
            body: JSON.stringify({
              contents: [{ parts: [{ text: `Dilo de forma ${estilo}: ${frase}` }] }],
              generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: vozGemini } } } }
            })
          },
          TIEMPO_TTS_MS
        )
      }
      if (!res.ok) throw errorHttp('Gemini', res.status, await leerError(res))
      const audio = audioGemini(await res.json().catch(() => null))
      if (!audio) throw new Error('Gemini no devolvió audio.')
      return comprobarAudio('Gemini', audio)
    }

    if (motor === 'google') {
      // clave propia de Cloud Text-to-Speech o, si no hay, la de Gemini (vale si el proyecto tiene la API activada)
      const clave = settings.getSecret('google-tts') || settings.getApiKey('gemini')
      if (!clave) throw new Error('Falta la clave de Google Cloud Text-to-Speech. Añádela en Ajustes › Voz.')
      const nombre = (voz.googleVoice || '').trim()
      const vozGoogle = /^[a-z]{2}-[A-Z]{2}-Chirp3-HD-[A-Za-z]+$/.test(nombre) ? nombre : 'es-US-Chirp3-HD-Charon'
      const res = await pedir(
        'Google',
        `${GOOGLE_TTS_URL}/text:synthesize`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': clave, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: { text: texto.slice(0, MAX_TEXTO_GOOGLE) },
            voice: { languageCode: vozGoogle.split('-').slice(0, 2).join('-'), name: vozGoogle },
            audioConfig: { audioEncoding: 'MP3', speakingRate: Math.min(2, Math.max(0.25, voz.ttsRate || 1)) }
          })
        },
        TIEMPO_TTS_MS
      )
      if (!res.ok) {
        const detalle = await leerError(res)
        if (res.status === 403) throw new Error(`Google rechazó la clave (403): ${detalle}. Activa «Cloud Text-to-Speech API» en el proyecto de la clave.`)
        throw errorHttp('Google', res.status, detalle)
      }
      const j = (await res.json().catch(() => null)) as { audioContent?: unknown } | null
      if (!j || typeof j.audioContent !== 'string') throw new Error('Google no devolvió audio.')
      return comprobarAudio('Google', aArrayBuffer(Buffer.from(j.audioContent, 'base64')))
    }

    throw new Error('El motor de voz configurado es el del sistema: la síntesis se hace en la interfaz, no en la nube.')
  }

  return { transcribe, synthesize }
}

/**
 * Normaliza el audio recibido por IPC: según la versión de Electron puede llegar como ArrayBuffer
 * o como vista (Buffer/Uint8Array, que puede compartir un bloque de memoria mayor).
 */
function aBytes(audio: unknown): Uint8Array<ArrayBuffer> {
  if (audio instanceof ArrayBuffer) return new Uint8Array(audio)
  if (ArrayBuffer.isView(audio)) {
    const copia = new Uint8Array(audio.byteLength)
    copia.set(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength))
    return copia
  }
  throw new Error('No se recibió audio para transcribir.')
}

/** límite de caracteres por petición a Azure (el servicio admite ~10 min de audio) */
const MAX_TEXTO_AZURE = 3000

const escaparXml = (t: string): string =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** Estilos expresivos que admite cada voz de Azure (los que se usan aquí). */
const ESTILOS_AZURE: Record<string, readonly string[]> = {
  'es-MX-JorgeNeural': ['chat', 'cheerful', 'excited', 'sad'],
  'es-MX-DaliaNeural': ['cheerful', 'sad'],
  'es-ES-AlvaroNeural': ['cheerful', 'sad'],
  'es-MX-Alejo:MAI-Voice-2': ['happy', 'joyful', 'excited', 'sad', 'regretful', 'hopeful', 'softvoice', 'surprised'],
  'es-MX-Valeria:MAI-Voice-2': ['happy', 'joyful', 'excited', 'sad', 'regretful', 'hopeful', 'softvoice', 'surprised'],
  'es-ES-Marta:MAI-Voice-2': ['friendlycheerful', 'excited', 'caringempathy', 'saddisappointed', 'encouraging', 'curious']
}

/** Tono de una frase, como lo haría una persona: alegre, entusiasmado, empático, curioso o neutro. */
export function tonoDeFrase(frase: string): 'alegre' | 'entusiasta' | 'empatico' | 'curioso' | 'neutro' {
  const t = frase.toLowerCase()
  if (/\b(lo siento|lamento|perd[oó]n|disculpa|no pude|no he podido|no encontr[eé]|fall[oó]|error|lastima|lástima|qué pena)\b/.test(t)) return 'empatico'
  if (/¡[^!]*!/.test(frase) && /\b(genial|excelente|perfecto|felicidades|enhorabuena|incre[ií]ble|listo|hecho|claro)\b/.test(t)) return 'entusiasta'
  if (/¡[^!]*!|\b(hola|buen[oa]s (d[ií]as|tardes|noches)|con gusto|encantad[oa]|claro que s[ií]|por supuesto)\b/.test(t)) return 'alegre'
  if (/¿[^?]*\?\s*$/.test(frase)) return 'curioso'
  return 'neutro'
}

const ESTILO_POR_TONO: Record<ReturnType<typeof tonoDeFrase>, readonly string[]> = {
  alegre: ['friendlycheerful', 'happy', 'cheerful', 'chat'],
  entusiasta: ['excited', 'joyful', 'cheerful'],
  empatico: ['caringempathy', 'regretful', 'softvoice', 'sad'],
  curioso: ['curious', 'chat'],
  neutro: ['chat']
}

/**
 * SSML para Azure: la voz elegida, en su idioma, con la velocidad de los ajustes. Si la voz admite
 * estilos expresivos, cada frase lleva el tono que le corresponde (alegre al saludar, empático al
 * disculparse…), como Cortana o Alexa. Las voces HD (DragonHD) ya ajustan la emoción solas.
 */
export function ssmlAzure(texto: string, voz: string, velocidad: number): string {
  const idioma = voz.split('-').slice(0, 2).join('-')
  const pct = Math.round((Math.min(2, Math.max(0.5, velocidad || 1)) - 1) * 100)
  const prosodia = (t: string): string => `<prosody rate='${pct >= 0 ? '+' : ''}${pct}%'>${escaparXml(t)}</prosody>`
  const estilos = ESTILOS_AZURE[voz]
  let cuerpo: string
  if (estilos) {
    const frases = texto.match(/[^.!?…]+[.!?…]*["»”)]*\s*/g) ?? [texto]
    cuerpo = frases
      .filter((f) => f.trim())
      .map((f) => {
        const estilo = ESTILO_POR_TONO[tonoDeFrase(f)].find((e) => estilos.includes(e))
        return estilo ? `<mstts:express-as style='${estilo}' styledegree='1.2'>${prosodia(f)}</mstts:express-as>` : prosodia(f)
      })
      .join('')
  } else cuerpo = prosodia(texto)
  return (
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='${idioma}'>` +
    `<voice name='${voz}'>${cuerpo}</voice></speak>`
  )
}

const MAX_TEXTO_GEMINI = 2000
const MAX_TEXTO_GOOGLE = 4500

const ESTILO_GEMINI: Record<ReturnType<typeof tonoDeFrase>, string> = {
  alegre: 'cálida y alegre, con una sonrisa',
  entusiasta: 'entusiasta y con energía',
  empatico: 'suave y comprensiva',
  curioso: 'curiosa y cercana',
  neutro: 'natural, serena y segura, como un asistente personal elegante'
}

/** Indicación de tono para Gemini TTS según la frase (y el ritmo de los ajustes). */
export function estiloGemini(frase: string, velocidad = 1): string {
  const ritmo = velocidad >= 1.2 ? ', hablando rápido' : velocidad <= 0.85 ? ', hablando despacio' : ''
  return ESTILO_GEMINI[tonoDeFrase(frase)] + ritmo
}

const aArrayBuffer = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer

/** WAV (RIFF) a partir de PCM de 16 bits mono. */
export function envolverWav(pcm: Uint8Array, muestreo = 24000): ArrayBuffer {
  const cab = Buffer.alloc(44)
  cab.write('RIFF', 0, 'ascii')
  cab.writeUInt32LE(36 + pcm.byteLength, 4)
  cab.write('WAVEfmt ', 8, 'ascii')
  cab.writeUInt32LE(16, 16)
  cab.writeUInt16LE(1, 20)
  cab.writeUInt16LE(1, 22)
  cab.writeUInt32LE(muestreo, 24)
  cab.writeUInt32LE(muestreo * 2, 28)
  cab.writeUInt16LE(2, 32)
  cab.writeUInt16LE(16, 34)
  cab.write('data', 36, 'ascii')
  cab.writeUInt32LE(pcm.byteLength, 40)
  return aArrayBuffer(Buffer.concat([cab, pcm]))
}

/**
 * Audio de una respuesta de Gemini: API de interacciones (`steps[].content[].data`, WAV) o
 * generateContent (`candidates[].content.parts[].inlineData`, PCM L16 a 24 kHz).
 */
export function audioGemini(respuesta: unknown): ArrayBuffer | null {
  let encontrado: { data: string; mime: string } | null = null
  const buscar = (v: unknown, prof = 0): void => {
    if (encontrado || !v || typeof v !== 'object' || prof > 8) return
    if (Array.isArray(v)) {
      for (const x of v) buscar(x, prof + 1)
      return
    }
    const o = v as Record<string, unknown>
    const mime = String(o['mimeType'] ?? o['mime_type'] ?? '')
    if (typeof o['data'] === 'string' && o['data'].length > 64 && (!mime || /^audio\//i.test(mime))) {
      encontrado = { data: o['data'], mime }
      return
    }
    for (const k of Object.keys(o)) buscar(o[k], prof + 1)
  }
  buscar(respuesta)
  if (!encontrado) return null
  const { data, mime } = encontrado as { data: string; mime: string }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' || /mpeg|mp3|ogg|wav/i.test(mime)) return aArrayBuffer(bytes)
  const muestreo = Number(/rate=(\d+)/i.exec(mime)?.[1]) || 24000
  return envolverWav(bytes, muestreo)
}

function comprobarAudio(servicio: string, datos: ArrayBuffer): ArrayBuffer {
  if (!datos.byteLength) throw new Error(`${servicio} devolvió un audio vacío.`)
  return datos
}
