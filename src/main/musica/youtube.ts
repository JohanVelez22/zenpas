/**
 * Búsqueda en YouTube sin API: se descarga la página de resultados y se lee el objeto `ytInitialData`
 * que YouTube incrusta en el HTML.
 *
 * El parser es robusto ante cambios menores de formato:
 * - localiza el objeto tras `var ytInitialData =`, `window["ytInitialData"] =` o `ytInitialData =`;
 * - extrae el JSON contando llaves (respetando cadenas y escapes) en lugar de depender de `;</script>`;
 * - recorre el árbol en orden de documento buscando `videoRenderer` y descarta anuncios, Shorts,
 *   directos programados y estanterías de Shorts;
 * - como último recurso, usa el primer `"videoId":"…"` que aparezca fuera de un anuncio.
 */

export interface VideoYouTube {
  videoId: string
  titulo: string
  canal?: string
  duracion?: string
  enDirecto?: boolean
}

const MARCADORES = ['var ytInitialData = ', 'var ytInitialData=', 'window["ytInitialData"] = ', "window['ytInitialData'] = ", 'ytInitialData = ']

/** Claves cuyo subárbol nunca contiene resultados válidos */
const IGNORAR = new Set([
  'adSlotRenderer',
  'promotedVideoRenderer',
  'promotedSparklesWebRenderer',
  'promotedSparklesTextSearchRenderer',
  'searchPyvRenderer',
  'reelShelfRenderer',
  'reelItemRenderer',
  'shortsLockupViewModel',
  'movieRenderer',
  'channelRenderer',
  'playlistRenderer',
  'radioRenderer',
  'backgroundPromoRenderer',
  'showingResultsForRenderer'
])

const ID_VALIDO = /^[A-Za-z0-9_-]{11}$/

/** Extrae un objeto JSON balanceado que empieza en `inicio` (que debe apuntar a '{'). */
export function extraerObjetoJson(texto: string, inicio: number): string | null {
  if (texto[inicio] !== '{') return null
  let profundidad = 0
  let enCadena = false
  let escape = false
  for (let i = inicio; i < texto.length; i++) {
    const c = texto[i]
    if (enCadena) {
      if (escape) escape = false
      else if (c === '\\') escape = true
      else if (c === '"') enCadena = false
      continue
    }
    if (c === '"') enCadena = true
    else if (c === '{') profundidad++
    else if (c === '}') {
      profundidad--
      if (profundidad === 0) return texto.slice(inicio, i + 1)
    }
  }
  return null
}

/** Devuelve el objeto ytInitialData del HTML o null si no se encuentra o no es JSON válido. */
export function extraerYtInitialData(html: string): unknown {
  for (const m of MARCADORES) {
    let desde = 0
    for (;;) {
      const k = html.indexOf(m, desde)
      if (k < 0) break
      desde = k + m.length
      let i = desde
      while (i < html.length && /\s/.test(html[i]!)) i++
      const json = extraerObjetoJson(html, i)
      if (!json) continue
      try {
        return JSON.parse(json)
      } catch {
        /* probar el siguiente */
      }
    }
  }
  return null
}

function texto(nodo: unknown): string {
  if (!nodo || typeof nodo !== 'object') return ''
  const n = nodo as { simpleText?: unknown; runs?: { text?: unknown }[] }
  if (typeof n.simpleText === 'string') return n.simpleText
  if (Array.isArray(n.runs)) return n.runs.map((r) => (typeof r?.text === 'string' ? r.text : '')).join('')
  return ''
}

function esShort(v: Record<string, unknown>): boolean {
  const nav = v['navigationEndpoint'] as Record<string, unknown> | undefined
  if (nav && typeof nav === 'object') {
    if ('reelWatchEndpoint' in nav) return true
    const url = (nav['commandMetadata'] as { webCommandMetadata?: { url?: unknown } } | undefined)?.webCommandMetadata?.url
    if (typeof url === 'string' && url.startsWith('/shorts/')) return true
  }
  return false
}

function esAnuncio(v: Record<string, unknown>): boolean {
  const badges = JSON.stringify(v['badges'] ?? '') + JSON.stringify(v['ownerBadges'] ?? '')
  return /BADGE_STYLE_TYPE_AD|"Anuncio"|"Ad"|"Patrocinado"/.test(badges) || 'adPlacementRenderer' in v
}

function aVideo(v: Record<string, unknown>): VideoYouTube | null {
  const id = v['videoId']
  if (typeof id !== 'string' || !ID_VALIDO.test(id)) return null
  if (esShort(v) || esAnuncio(v)) return null
  if (v['upcomingEventData']) return null // estreno o directo programado: no se puede reproducir aún
  const titulo = texto(v['title']).trim()
  if (!titulo) return null
  const badges = JSON.stringify(v['badges'] ?? '')
  const enDirecto = /LIVE|EN DIRECTO|BADGE_STYLE_TYPE_LIVE_NOW/.test(badges) || !v['lengthText']
  const video: VideoYouTube = { videoId: id, titulo }
  const canal = texto(v['ownerText'] ?? v['longBylineText'] ?? v['shortBylineText']).trim()
  if (canal) video.canal = canal
  const duracion = texto(v['lengthText']).trim()
  if (duracion) video.duracion = duracion
  if (enDirecto) video.enDirecto = true
  return video
}

/** Lista los vídeos de los resultados en orden (sin anuncios ni Shorts). */
export function videosDeResultados(datos: unknown, max = 10): VideoYouTube[] {
  const salida: VideoYouTube[] = []
  const vistos = new Set<string>()
  const visitar = (nodo: unknown, profundidad: number): void => {
    if (salida.length >= max || profundidad > 60 || !nodo || typeof nodo !== 'object') return
    if (Array.isArray(nodo)) {
      for (const x of nodo) visitar(x, profundidad + 1)
      return
    }
    for (const [clave, valor] of Object.entries(nodo as Record<string, unknown>)) {
      if (salida.length >= max) return
      if (IGNORAR.has(clave)) continue
      if (clave === 'videoRenderer' && valor && typeof valor === 'object') {
        const v = aVideo(valor as Record<string, unknown>)
        if (v && !vistos.has(v.videoId)) {
          vistos.add(v.videoId)
          salida.push(v)
        }
        continue
      }
      visitar(valor, profundidad + 1)
    }
  }
  visitar(datos, 0)
  return salida
}

/**
 * Primer vídeo reproducible de una página de resultados de YouTube.
 * Prefiere vídeos normales a directos; si solo hay directos, devuelve el primero.
 */
export function primerVideo(html: string): VideoYouTube | null {
  const datos = extraerYtInitialData(html)
  if (datos) {
    const videos = videosDeResultados(datos, 10)
    const normal = videos.find((v) => !v.enDirecto)
    if (normal) return normal
    if (videos[0]) return videos[0]
  }
  // último recurso: primer videoId que no esté en un bloque de anuncio
  const re = /"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,4000}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/g
  const m = re.exec(html)
  if (m) {
    let titulo = m[2]!
    try {
      titulo = JSON.parse(`"${titulo}"`) as string
    } catch {
      /* se deja tal cual */
    }
    return { videoId: m[1]!, titulo }
  }
  return null
}
