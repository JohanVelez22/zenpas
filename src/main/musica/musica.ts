/**
 * Reproducción de música por voz: «pon Despacito», «pon música de Shakira en Spotify».
 *
 * - YouTube / YouTube Music: se busca la canción descargando la página de resultados de YouTube (sin API
 *   ni clave), se elige el primer vídeo que no sea anuncio ni Short y se abre
 *   https://www.youtube.com/watch?v=ID (o https://music.youtube.com/watch?v=ID) en el navegador, que
 *   empieza a reproducir solo.
 * - Spotify: con la app de escritorio. Si se conoce el id de la canción se abre `spotify:track:<id>`, que
 *   suena sola. Si no, se abre la búsqueda, se pega la consulta y se pulsa «Reproducir» en el mejor
 *   resultado con UI Automation (ver spotifyUia.ts). Se verifica leyendo el título de la ventana de
 *   Spotify («Artista - Canción» cuando suena) durante unos segundos y, si suena, Spotify se minimiza para
 *   que la música siga en segundo plano. Sin la app se abre https://open.spotify.com/search/<consulta>.
 *
 * Si el usuario no dice dónde, se usa el servicio de los ajustes («auto»: Spotify si la app está
 * instalada, si no YouTube). Si lo dice («en YouTube»), se respeta solo para esa canción.
 */
import { join } from 'node:path'
import { APP_SPOTIFY, ejecutarPlan, VK, type Paso, type PlanAutomatizacion } from '../mensajeria/automatizacion'
import { escribirJsonAtomico, leerJson } from '../memoria/persistencia'
import { ejecutarPowerShell } from '../herramientas/powershell'
import { scriptControlMedios } from '../herramientas/integradas/multimedia'
import { buscarPistaSpotify, claveConsulta } from './idSpotify'
import { leerResultadoUia, SCRIPT_MINIMIZAR_SPOTIFY, scriptReproducirResultado, type ResultadoUia } from './spotifyUia'
import type { Entorno } from '../herramientas/tipos'
import { urlBusquedaSpotifyWeb, urlBusquedaYouTube, urlVideoYouTube } from './enlaces'
import { primerVideo, type VideoYouTube } from './youtube'

export type ServicioMusica = 'youtube' | 'youtube_music' | 'spotify'
export const SERVICIOS: ServicioMusica[] = ['youtube', 'youtube_music', 'spotify']

export interface ResultadoMusica {
  ok: boolean
  servicio: ServicioMusica
  /** título del vídeo o canción, si se conoce */
  titulo?: string
  url?: string
  /** true si estamos razonablemente seguros de que ya está sonando */
  reproduciendo: boolean
  mensaje: string
  video?: VideoYouTube
}

export interface ReproductorMusica {
  reproducir(consulta: string, servicio?: ServicioMusica, signal?: AbortSignal): Promise<ResultadoMusica>
  ultimoServicio(): ServicioMusica
}

const NOMBRES: Record<ServicioMusica, string> = { youtube: 'YouTube', youtube_music: 'YouTube Music', spotify: 'Spotify' }

const CABECERAS_YOUTUBE: Record<string, string> = {
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.5',
  Accept: 'text/html,application/xhtml+xml',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  // evita la página de consentimiento de cookies en la UE (sin ella no hay ytInitialData)
  Cookie: 'CONSENT=YES+cb; SOCS=CAI'
}

const MAX_HTML = 6 * 1024 * 1024

/** Busca en YouTube y devuelve el primer vídeo (o null). Lanza si falla la red. */
export async function buscarEnYouTube(fetchFn: typeof fetch, consulta: string, signal?: AbortSignal): Promise<VideoYouTube | null> {
  const limite = AbortSignal.timeout(15_000)
  const senal = signal ? AbortSignal.any([signal, limite]) : limite
  const r = await fetchFn(urlBusquedaYouTube(consulta), { headers: CABECERAS_YOUTUBE, signal: senal, redirect: 'follow' })
  if (!r.ok) throw new Error(`YouTube respondió ${r.status}.`)
  const html = await r.text()
  return primerVideo(html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html)
}

/**
 * Secuencia de teclado para Spotify Desktop tras abrir `spotify:search:<consulta>` (mejor esfuerzo,
 * probada con la interfaz de Spotify 1.2.x; cambia entre versiones):
 *   1. Ctrl+L enfoca el cuadro de búsqueda y Ctrl+A selecciona lo que tenga.
 *   2. Se pega la consulta en texto plano: algunas versiones de Spotify muestran la del enlace con «+»
 *      en vez de espacios («Iron+Man+Black+Sabbath») y así la búsqueda no encuentra nada.
 *   3. Enter confirma la búsqueda.
 * Solo se usa si no se encontró el id de la canción: en Spotify 1.3 el botón de reproducir del
 * resultado principal no se alcanza con el teclado (Tab cae en «Volver»; Enter abre el álbum).
 */
export function secuenciaSpotify(consulta: string): Paso[] {
  return [
    { tipo: 'teclas', vks: [VK.CTRL, VK.L] },
    { tipo: 'esperar', ms: 400 },
    { tipo: 'teclas', vks: [VK.CTRL, VK.A] },
    { tipo: 'pegarTexto', texto: consulta.trim() },
    { tipo: 'esperar', ms: 300 },
    { tipo: 'teclas', vks: [VK.ENTER] },
    { tipo: 'esperar', ms: 1500 }
  ]
}

/** Secuencia de ejemplo (para pruebas y documentación). */
export const SECUENCIA_SPOTIFY: Paso[] = secuenciaSpotify('consulta')

/** Abrir `spotify:track:<id>` la reproduce sin teclas (probado en Spotify 1.3.13). */
export function planPistaSpotify(id: string): PlanAutomatizacion {
  if (!/^[A-Za-z0-9]{22}$/.test(id)) throw new Error('Id de Spotify no válido.')
  return { app: APP_SPOTIFY, uri: `spotify:track:${id}`, pasos: [{ tipo: 'esperar', ms: 2500 }], esperaAbiertaMs: 1000, esperaArranqueMs: 6000, limiteVentanaMs: 30_000 }
}

/**
 * Abre la búsqueda de Spotify vacía. La consulta la escribe después scriptReproducirResultado con
 * UI Automation: en Spotify 1.3.13 las teclas (secuenciaSpotify) ya no llegan al cuadro de búsqueda,
 * y con `spotify:search:<consulta>` se veía la consulta con «+» en lugar de espacios.
 */
export function planSpotify(_consulta: string): PlanAutomatizacion {
  return { app: APP_SPOTIFY, uri: 'spotify:search:', pasos: [{ tipo: 'esperar', ms: 1200 }], esperaAbiertaMs: 1500, esperaArranqueMs: 7000, limiteVentanaMs: 30_000 }
}

/** lecturas del título tras darle a reproducir (cada PAUSA_SONDEO_MS) */
const SONDEOS_TITULO = 8
const PAUSA_SONDEO_MS = process.env['VITEST'] ? 1 : 750
const PAUSA_TRAS_PAUSAR_MS = process.env['VITEST'] ? 1 : 600
const esperar = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((res, rej) => {
    if (signal?.aborted) return rej(signal.reason)
    const t = setTimeout(res, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), rej(signal.reason)), { once: true })
  })

const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'the', 'a', 'of', 'cancion', 'tema', 'spotify'])
const palabras = (t: string): string[] =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9ñ]+/)
    .filter((p) => p.length > 1 && !VACIAS.has(p))

/** ¿El título de la ventana de Spotify («AC/DC - Back In Black») es ya lo que se pide? */
export function tituloCoincide(consulta: string, titulo: string | undefined): boolean {
  const q = palabras(consulta)
  if (!q.length || !titulo || TITULO_SPOTIFY_INACTIVO.test(titulo.trim())) return false
  const t = new Set(palabras(titulo))
  return q.every((p) => t.has(p))
}

const SCRIPT_TITULO_SPOTIFY = "(Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle"

const TITULO_SPOTIFY_INACTIVO = /^spotify( premium| free)?$/i

/** ¿El título de la ventana indica que empezó a sonar algo nuevo? */
export function spotifyEstaSonando(antes: string | undefined, despues: string | undefined): boolean {
  const d = (despues ?? '').trim()
  if (!d || TITULO_SPOTIFY_INACTIVO.test(d)) return false
  return d !== (antes ?? '').trim()
}

export function crearReproductorMusica(
  entorno: Entorno,
  dataDir: string,
  preferido: () => 'auto' | ServicioMusica = () => 'auto'
): ReproductorMusica {
  const archivo = join(dataDir, 'musica.json')
  const leido = leerJson<{ ultimoServicio?: unknown; pistas?: Record<string, string> }>(archivo, {})
  /** consulta → id de Spotify ya resueltos (no repetir la búsqueda en internet) */
  const pistas: Record<string, string> = Object.fromEntries(
    Object.entries(leido?.pistas && typeof leido.pistas === 'object' ? leido.pistas : {}).filter(([, v]) => typeof v === 'string' && /^[A-Za-z0-9]{22}$/.test(v)).slice(-200)
  )
  let ultimo: ServicioMusica = SERVICIOS.includes(leido?.ultimoServicio as ServicioMusica) ? (leido.ultimoServicio as ServicioMusica) : 'youtube'
  /** se aprende la primera vez que se intenta abrir la app (null = aún no se sabe) */
  let spotifyInstalado: boolean | null = null

  let pistasNuevas = false
  const recordar = (s: ServicioMusica): void => {
    if (s === ultimo && !pistasNuevas) return
    pistasNuevas = false
    ultimo = s
    try {
      escribirJsonAtomico(archivo, { ultimoServicio: s, pistas })
    } catch (e) {
      console.warn('[zenpas] no se pudo guardar el servicio de música', e)
    }
  }

  const youtube = async (consulta: string, servicio: 'youtube' | 'youtube_music', signal?: AbortSignal): Promise<ResultadoMusica> => {
    let video: VideoYouTube | null = null
    let errorRed = ''
    try {
      video = await buscarEnYouTube(entorno.fetch, consulta, signal)
    } catch (e) {
      if (signal?.aborted) throw e
      errorRed = (e as Error).message
    }
    if (!video) {
      const url = urlBusquedaYouTube(consulta)
      await entorno.electron.abrirExterno(url)
      return {
        ok: true,
        servicio,
        url,
        reproduciendo: false,
        mensaje: `No pude elegir un vídeo automáticamente${errorRed ? ` (${errorRed})` : ''}, así que abrí los resultados de «${consulta}» en YouTube para que el usuario elija.`
      }
    }
    const url = urlVideoYouTube(video.videoId, servicio)
    await entorno.electron.abrirExterno(url)
    return {
      ok: true,
      servicio,
      titulo: video.titulo,
      url,
      video,
      reproduciendo: true,
      mensaje: `Reproduciendo «${video.titulo}»${video.canal ? ` de ${video.canal}` : ''} en ${NOMBRES[servicio]}.`
    }
  }

  /** lee el título de la ventana de Spotify («Artista - Canción» cuando suena algo) */
  const tituloSpotify = async (signal?: AbortSignal): Promise<string> => (await ejecutarPowerShell(entorno.ejecutor, SCRIPT_TITULO_SPOTIFY, { signal, timeoutMs: 8000 })).trim()
  /** espera hasta ~6 s a que Spotify empiece a sonar (el título cambia con un retraso variable) */
  const esperarSonando = async (
    consulta: string,
    antes: string | undefined,
    primero: string | undefined,
    signal?: AbortSignal,
    estricto = false
  ): Promise<string | null> => {
    let titulo = primero
    for (let i = 0; ; i++) {
      // si ya sonaba una canción, un título nuevo no basta: puede ser la cola avanzando (caso real: con
      // «You Shook Me All Night Long» sonando, «modo Iron Man» dio por buena «Thunderstruck»)
      const sonabaAlgo = estricto || (Boolean(antes?.trim()) && !TITULO_SPOTIFY_INACTIVO.test(antes!.trim()))
      if (titulo && (tituloCoincide(consulta, titulo) || (!sonabaAlgo && spotifyEstaSonando(antes, titulo)))) return titulo
      if (i >= SONDEOS_TITULO) return null
      await esperar(PAUSA_SONDEO_MS, signal)
      try {
        titulo = await tituloSpotify(signal)
      } catch (e) {
        if (signal?.aborted) throw e
      }
    }
  }
  /** la música sigue sonando y Zenpas (o lo que estabas usando) queda a la vista */
  const aSegundoPlano = async (signal?: AbortSignal): Promise<void> => {
    try {
      await ejecutarPowerShell(entorno.ejecutor, SCRIPT_MINIMIZAR_SPOTIFY, { signal, timeoutMs: 8000 })
    } catch (e) {
      if (signal?.aborted) throw e
    }
  }
  const sonando = async (titulo: string, signal?: AbortSignal): Promise<ResultadoMusica> => {
    await aSegundoPlano(signal)
    return { ok: true, servicio: 'spotify', titulo, reproduciendo: true, mensaje: `Reproduciendo «${titulo}» en Spotify.` }
  }

  const spotify = async (consulta: string, signal?: AbortSignal, webSiFalta = true): Promise<ResultadoMusica> => {
    const web = async (motivo: string): Promise<ResultadoMusica> => {
      const url = urlBusquedaSpotifyWeb(consulta)
      await entorno.electron.abrirExterno(url)
      return { ok: true, servicio: 'spotify', url, reproduciendo: false, mensaje: `${motivo} Abrí la búsqueda «${consulta}» en Spotify Web: pulsa reproducir en el primer resultado.` }
    }
    if (entorno.plataforma !== 'win32') return web('La app de Spotify solo se automatiza en Windows.')
    // si ya está sonando lo que se pide, no se toca (pulsar reproducir lo pausaría)
    let antes: string | undefined
    try {
      antes = await tituloSpotify(signal)
      if (tituloCoincide(consulta, antes)) {
        spotifyInstalado = true
        return { ok: true, servicio: 'spotify', titulo: antes, reproduciendo: true, mensaje: `«${antes}» ya está sonando en Spotify.` }
      }
    } catch (e) {
      if (signal?.aborted) throw e
    }
    // si ya sonaba otra canción, solo vale un título que coincida (si no, la cola avanzando o el primer
    // tema del álbum se daban por buenos: caso real, «Hells Bells» en vez de «Back in Black»)
    const sonabaOtra = Boolean(antes?.trim()) && !TITULO_SPOTIFY_INACTIVO.test(antes!.trim())
    // 1) con el id de la canción (conocida o ya resuelta antes), la app la reproduce sola
    const id = pistas[claveConsulta(consulta)] ?? (await buscarPistaSpotify(entorno.fetch, consulta, signal).catch(() => null))?.id
    if (id) {
      // caso real (Spotify 1.3.13): con otra canción sonando, abrir spotify:track:<id> no la cambia;
      // en pausa sí la reproduce. Se pausa primero.
      if (sonabaOtra) {
        try {
          await ejecutarPowerShell(entorno.ejecutor, scriptControlMedios('pausar'), { signal, timeoutMs: 10_000 })
          await esperar(PAUSA_TRAS_PAUSAR_MS, signal)
        } catch (e) {
          if (signal?.aborted) throw e
        }
      }
      try {
        const rp = await ejecutarPlan(entorno.ejecutor, planPistaSpotify(id), signal)
        if (rp.estado === 'no_instalada') {
          spotifyInstalado = false
          if (!webSiFalta) return { ok: false, servicio: 'spotify', reproduciendo: false, mensaje: 'Spotify no está instalado.' }
          return web('Spotify no está instalado.')
        }
        spotifyInstalado = true
        const t = await esperarSonando(consulta, rp.tituloAntes ?? antes, rp.tituloDespues, signal, sonabaOtra)
        console.info(`[zenpas] Spotify por id ${id}: ${t ? `suena «${t}»` : 'no confirmó que sonara'} (título antes «${rp.tituloAntes ?? antes ?? ''}», después «${rp.tituloDespues ?? ''}»)`)
        if (t) return await sonando(t, signal)
      } catch (e) {
        if (signal?.aborted) throw e
        console.warn(`[zenpas] Spotify por id ${id} falló: ${(e as Error).message}`)
      }
    }
    // 2) búsqueda en la app y se pulsa «Reproducir» en el mejor resultado con la accesibilidad de Windows
    let r
    try {
      r = await ejecutarPlan(entorno.ejecutor, planSpotify(consulta), signal)
    } catch (e) {
      if (signal?.aborted) throw e
      return {
        ok: true,
        servicio: 'spotify',
        reproduciendo: false,
        mensaje: `Abrí Spotify, pero no pude buscar «${consulta}» (${(e as Error).message}). Busca la canción y pulsa reproducir.`
      }
    }
    if (r.estado === 'no_instalada') {
      spotifyInstalado = false
      if (!webSiFalta) return { ok: false, servicio: 'spotify', reproduciendo: false, mensaje: 'Spotify no está instalado.' }
      return web('Spotify no está instalado.')
    }
    spotifyInstalado = true
    const previo = r.tituloAntes ?? antes
    let uia: ResultadoUia = { estado: 'error' }
    // dos intentos: a veces los resultados tardan o la búsqueda del enlace pisa la escrita (2 de 5 en el PC de Johan)
    for (let intento = 0; intento < 2 && uia.estado !== 'ok'; intento++) {
      try {
        uia = leerResultadoUia(await ejecutarPowerShell(entorno.ejecutor, scriptReproducirResultado(consulta), { signal, timeoutMs: 35_000 }))
      } catch (e) {
        if (signal?.aborted) throw e
        console.warn('[zenpas] Spotify: no pude pulsar reproducir', (e as Error).message)
      }
      if (uia.estado !== 'ok') console.warn(`[zenpas] Spotify: botón de reproducir no encontrado (intento ${intento + 1})`, uia)
      else console.info(`[zenpas] Spotify: pulsé reproducir en el resultado de «${consulta}» (intento ${intento + 1})`)
      if (uia.estado === 'no_ventana') break
    }
    const t = await esperarSonando(consulta, previo, r.tituloDespues, signal, sonabaOtra)
    if (t) return await sonando(t, signal)
    // aunque no suene, Spotify no se queda tapando lo que estabas haciendo
    await aSegundoPlano(signal)
    return {
      ok: true,
      servicio: 'spotify',
      reproduciendo: false,
      mensaje: `Abrí la búsqueda «${consulta}» en Spotify, pero no logré darle a reproducir: todavía NO está sonando. Pulsa reproducir en el resultado que quieras.`
    }
  }

  return {
    ultimoServicio: () => ultimo,
    async reproducir(consultaBruta, servicioPedido, signal) {
      const consulta = String(consultaBruta ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        // «algo de Shakira», «música de Queen» → el artista (si no, Spotify busca la frase literal)
        .replace(/^(?:algo|musica|música|canciones|una canci[oó]n|un tema|temas|[eé]xitos|lo mejor)\s+de\s+(?=\S)/i, '')
        .slice(0, 200)
      const pref = preferido()
      const explicito = Boolean(servicioPedido && SERVICIOS.includes(servicioPedido))
      // sin servicio dicho: el de los ajustes; en «auto», Spotify si es Windows y no se sabe que falte
      const predeterminado: ServicioMusica =
        pref !== 'auto' ? pref : entorno.plataforma === 'win32' && spotifyInstalado !== false ? 'spotify' : 'youtube'
      const servicio = explicito ? servicioPedido! : predeterminado
      if (!consulta) return { ok: false, servicio, reproduciendo: false, mensaje: 'Falta qué canción o artista reproducir.' }
      const auto = !explicito && pref === 'auto'
      let r = servicio === 'spotify' ? await spotify(consulta, signal, !auto) : await youtube(consulta, servicio, signal)
      // en automático, sin la app de Spotify se usa YouTube (que sí reproduce solo) en vez de Spotify Web
      if (auto && servicio === 'spotify' && spotifyInstalado === false) r = await youtube(consulta, 'youtube', signal)
      if (r.ok) recordar(r.servicio)
      return r
    }
  }
}
