/**
 * Catálogo de voces de ElevenLabs para elegir sin salir de Zenpas: las voces de la cuenta (incluidas
 * las predeterminadas de ElevenLabs) y la biblioteca pública, filtrable por idioma y texto. La clave
 * nunca sale del proceso principal.
 */
import type { VozCatalogo } from '../../shared/types'

const API = 'https://api.elevenlabs.io'
const TIEMPO_MS = 15_000
/** de dónde se aceptan muestras de audio (las URL vienen de la API de ElevenLabs) */
const HOSTS_MUESTRA = /^https:\/\/(?:storage\.googleapis\.com|[a-z0-9.-]+\.elevenlabs\.io)\//i

type Fetch = typeof fetch

async function pedirJson(f: Fetch, clave: string, url: string, init: RequestInit = {}): Promise<unknown> {
  let r: Response
  try {
    r = await f(url, { ...init, headers: { 'xi-api-key': clave, Accept: 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIEMPO_MS) })
  } catch (e) {
    throw new Error(`No se pudo conectar con ElevenLabs: ${(e as Error).message}`)
  }
  if (!r.ok) {
    let detalle = ''
    try {
      const j = (await r.json()) as { detail?: { message?: string; status?: string } | string }
      detalle = typeof j.detail === 'string' ? j.detail : [j.detail?.status, j.detail?.message].filter(Boolean).join(': ')
    } catch {
      /* sin cuerpo */
    }
    if (r.status === 401 && /permission|voices_read/i.test(detalle))
      throw new Error('Tu clave de ElevenLabs no tiene permiso para ver voces (voices_read). Puedes usar las predeterminadas, o crear una clave con ese permiso en elevenlabs.io › API Keys.')
    if (r.status === 401) throw new Error('ElevenLabs rechazó la clave. Revísala en Ajustes › Voz.')
    if (/free users cannot use library voices/i.test(detalle)) throw new Error('Con la cuenta gratuita de ElevenLabs no se pueden usar voces de la biblioteca; usa una predeterminada.')
    throw new Error(`ElevenLabs respondió ${r.status}${detalle ? `: ${detalle}` : ''}.`)
  }
  return r.json()
}

const texto = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

interface VozApi {
  voice_id?: string
  name?: string
  description?: string
  category?: string
  preview_url?: string
  labels?: Record<string, string>
  public_owner_id?: string
  language?: string
  accent?: string
  gender?: string
  age?: string
  use_case?: string
  descriptive?: string
  verified_languages?: { language?: string; accent?: string; locale?: string; preview_url?: string }[]
}

function aCatalogo(v: VozApi, propia: boolean, idioma?: string): VozCatalogo | null {
  const id = texto(v.voice_id)
  if (!id || !/^[A-Za-z0-9]{10,40}$/.test(id)) return null
  const l = v.labels ?? {}
  const verificado = idioma ? v.verified_languages?.find((x) => x.language === idioma) : undefined
  return {
    id,
    nombre: texto(v.name) ?? id,
    descripcion: texto(v.description)?.slice(0, 200),
    idioma: texto(verificado?.language) ?? texto(v.language) ?? texto(l['language']),
    acento: texto(verificado?.accent) ?? texto(v.accent) ?? texto(l['accent']),
    genero: texto(v.gender) ?? texto(l['gender']),
    estilo: texto(v.descriptive) ?? texto(l['descriptive']) ?? texto(v.use_case) ?? texto(l['use_case']),
    muestra: texto(verificado?.preview_url) ?? texto(v.preview_url),
    propia,
    predeterminada: v.category === 'premade',
    propietario: texto(v.public_owner_id)
  }
}

const SIN_PERMISO = /permiso para ver voces/

/**
 * Las voces predeterminadas con sus muestras, de la lista pública de ElevenLabs (no necesita clave ni gasta
 * créditos). Caso real: con una clave sin «voices_read» las predeterminadas salían sin botón «Escuchar».
 */
export async function vocesPredeterminadasPublicas(f: Fetch = fetch): Promise<VozCatalogo[]> {
  let r: Response
  try {
    r = await f(`${API}/v1/voices`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIEMPO_MS) })
  } catch (e) {
    throw new Error(`No se pudo conectar con ElevenLabs: ${(e as Error).message}`)
  }
  if (!r.ok) throw new Error(`ElevenLabs respondió ${r.status}.`)
  const j = (await r.json()) as { voices?: VozApi[] }
  return (j.voices ?? [])
    .filter((v) => v.category === 'premade')
    .map((v) => aCatalogo(v, true, 'es'))
    .filter((v): v is VozCatalogo => v !== null)
    .map((v) => ({ ...v, propia: true, predeterminada: true }))
}

/** Voces de la cuenta: las predeterminadas de ElevenLabs y las añadidas por el usuario. */
export async function vocesCuenta(clave: string, f: Fetch = fetch): Promise<VozCatalogo[]> {
  try {
    const j = (await pedirJson(f, clave, `${API}/v2/voices?page_size=100`)) as { voices?: VozApi[] }
    return (j.voices ?? []).map((v) => aCatalogo(v, true, 'es')).filter((v): v is VozCatalogo => v !== null)
  } catch (e) {
    // sin permiso para listar: las predeterminadas (las que sirven con cualquier clave), con sus muestras
    if (SIN_PERMISO.test((e as Error).message)) {
      const publicas = await vocesPredeterminadasPublicas(f).catch(() => [])
      if (publicas.length) return publicas
    }
    throw e
  }
}

/** Biblioteca pública, por idioma («es») y texto («narrador», «colombiano»…). */
export async function buscarBiblioteca(clave: string, op: { idioma?: string; busqueda?: string; genero?: string }, f: Fetch = fetch): Promise<VozCatalogo[]> {
  const q = new URLSearchParams({ page_size: '40', sort: 'usage_character_count_1y' })
  const idioma = (op.idioma ?? '').trim().toLowerCase().split(/[-_]/)[0]
  if (idioma && /^[a-z]{2}$/.test(idioma)) q.set('language', idioma)
  const busqueda = (op.busqueda ?? '').trim().slice(0, 80)
  if (busqueda) q.set('search', busqueda)
  if (op.genero === 'male' || op.genero === 'female') q.set('gender', op.genero)
  let j: { voices?: VozApi[] }
  try {
    j = (await pedirJson(f, clave, `${API}/v1/shared-voices?${q}`)) as { voices?: VozApi[] }
  } catch (e) {
    if (SIN_PERMISO.test((e as Error).message))
      throw new Error(
        'Tu clave de ElevenLabs no puede buscar en la biblioteca: le falta el permiso «Voices: Read» (créalo en elevenlabs.io › API Keys). ' +
          'Además, con la cuenta gratuita las voces de la biblioteca no se pueden usar desde Zenpas; las predeterminadas de «Tus voces» sí.'
      )
    throw e
  }
  return (j.voices ?? []).map((v) => aCatalogo(v, false, idioma || undefined)).filter((v): v is VozCatalogo => v !== null)
}

/**
 * Añade una voz de la biblioteca a la cuenta (la API solo sintetiza con voces de la cuenta).
 * Devuelve el id con el que queda. Si ya estaba, devuelve el mismo.
 */
export async function anadirDeBiblioteca(clave: string, propietario: string, id: string, nombre: string, f: Fetch = fetch): Promise<string> {
  if (!/^[A-Za-z0-9]{10,80}$/.test(propietario) || !/^[A-Za-z0-9]{10,40}$/.test(id)) throw new Error('Voz no válida.')
  const mias = await vocesCuenta(clave, f).catch(() => [])
  if (mias.some((v) => v.id === id)) return id
  try {
    const j = (await pedirJson(f, clave, `${API}/v1/voices/add/${encodeURIComponent(propietario)}/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ new_name: nombre.slice(0, 80) || 'Voz de Zenpas' })
    })) as { voice_id?: string }
    return texto(j.voice_id) ?? id
  } catch (e) {
    const m = (e as Error).message
    if (/limit|slots|subscription|plan|tier|upgrade|402|403/i.test(m))
      throw new Error(`Tu plan de ElevenLabs no permite añadir más voces de la biblioteca (${m}) Elige una de «Tus voces» o libera un espacio en tu cuenta.`)
    throw e
  }
}

/** Descarga la muestra de una voz (mp3) para escucharla en Ajustes. */
export async function muestra(url: string, f: Fetch = fetch): Promise<ArrayBuffer> {
  if (!HOSTS_MUESTRA.test(url)) throw new Error('Muestra no válida.')
  const r = await f(url, { signal: AbortSignal.timeout(TIEMPO_MS) })
  if (!r.ok) throw new Error(`No se pudo descargar la muestra (${r.status}).`)
  const b = await r.arrayBuffer()
  if (b.byteLength > 5 * 1024 * 1024) throw new Error('La muestra es demasiado grande.')
  return b
}
