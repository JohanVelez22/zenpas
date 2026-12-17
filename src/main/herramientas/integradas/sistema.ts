/** Herramientas para abrir aplicaciones, webs, carpetas y buscar archivos. */
import { opendir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { normalizar } from '../../memoria/texto'
import { ejecutarPowerShell, literalPs } from '../powershell'
import { appsDestacadas, crearInventarioApps, establecerInventario, type AppInstalada, type InventarioApps } from './inventarioApps'
import { fallo, ok, SOLO_WINDOWS, type DependenciasIntegradas, type Entorno, type Herramienta } from '../tipos'

/* ───────────────────────── Aplicaciones ───────────────────────── */

interface Alias {
  nombre: string
  /** nombre visible a buscar primero en el menú Inicio */
  inicio?: string
  exe?: string[]
  uri?: string
}

const ALIAS: Record<string, Alias> = {}
function alias(claves: string[], a: Alias): void {
  for (const c of claves) ALIAS[normalizar(c)] = a
}
alias(['navegador', 'navegador web', 'internet', 'el navegador'], { nombre: 'el navegador', uri: 'https://www.google.com' })
alias(['bloc de notas', 'notepad', 'bloc'], { nombre: 'el Bloc de notas', exe: ['notepad.exe'] })
alias(['calculadora', 'calculator'], { nombre: 'la Calculadora', exe: ['calc.exe'] })
alias(['explorador', 'explorador de archivos', 'archivos', 'mis archivos', 'file explorer'], { nombre: 'el Explorador de archivos', exe: ['explorer.exe'] })
alias(['configuracion', 'ajustes', 'configuracion de windows', 'settings'], { nombre: 'Configuración', uri: 'ms-settings:' })
alias(['paint'], { nombre: 'Paint', inicio: 'Paint', exe: ['mspaint.exe'] })
alias(['terminal', 'windows terminal'], { nombre: 'la Terminal', exe: ['wt.exe', 'powershell.exe'] })
alias(['simbolo del sistema', 'cmd', 'consola'], { nombre: 'el Símbolo del sistema', exe: ['cmd.exe'] })
alias(['powershell'], { nombre: 'PowerShell', exe: ['powershell.exe'] })
alias(['administrador de tareas', 'task manager'], { nombre: 'el Administrador de tareas', exe: ['taskmgr.exe'] })
alias(['panel de control'], { nombre: 'el Panel de control', exe: ['control.exe'] })
alias(['spotify'], { nombre: 'Spotify', inicio: 'Spotify', uri: 'spotify:' })
alias(['vscode', 'vs code', 'visual studio code', 'code'], { nombre: 'Visual Studio Code', inicio: 'Visual Studio Code', exe: ['code'] })
alias(['word', 'microsoft word'], { nombre: 'Word', inicio: 'Word', exe: ['winword.exe'] })
alias(['excel', 'microsoft excel'], { nombre: 'Excel', inicio: 'Excel', exe: ['excel.exe'] })
alias(['powerpoint', 'microsoft powerpoint'], { nombre: 'PowerPoint', inicio: 'PowerPoint', exe: ['powerpnt.exe'] })
alias(['outlook'], { nombre: 'Outlook', inicio: 'Outlook', exe: ['outlook.exe'] })
alias(['edge', 'microsoft edge'], { nombre: 'Microsoft Edge', exe: ['msedge.exe'] })
alias(['chrome', 'google chrome'], { nombre: 'Google Chrome', inicio: 'Google Chrome', exe: ['chrome.exe'] })
alias(['firefox', 'mozilla firefox'], { nombre: 'Firefox', inicio: 'Firefox', exe: ['firefox.exe'] })
alias(['whatsapp'], { nombre: 'WhatsApp', inicio: 'WhatsApp', uri: 'whatsapp:' })
alias(['discord'], { nombre: 'Discord', inicio: 'Discord' })
alias(['teams', 'microsoft teams'], { nombre: 'Teams', inicio: 'Teams', uri: 'msteams:' })
alias(['camara'], { nombre: 'la Cámara', uri: 'microsoft.windows.camera:' })
alias(['correo', 'mail'], { nombre: 'Correo', uri: 'outlookmail:' })
alias(['tienda', 'microsoft store', 'store'], { nombre: 'Microsoft Store', uri: 'ms-windows-store:' })
alias(['fotos'], { nombre: 'Fotos', uri: 'ms-photos:' })
alias(['reloj', 'alarmas', 'cronometro'], { nombre: 'el Reloj', uri: 'ms-clock:' })
alias(['calendario'], { nombre: 'el Calendario', uri: 'outlookcal:' })
alias(['mapas'], { nombre: 'Mapas', uri: 'bingmaps:' })
alias(['recortes', 'herramienta de recortes'], { nombre: 'Recortes', uri: 'ms-screenclip:' })
alias(['xbox'], { nombre: 'Xbox', uri: 'xbox:' })

/**
 * Servicios web que el usuario llama «aplicación» («abre YouTube», «abre Netflix»). Solo se usan si no hay
 * una app instalada con ese nombre en el menú Inicio (p. ej. la app de Netflix de la Tienda tiene prioridad).
 */
const WEBS: Record<string, { nombre: string; url: string }> = {}
function web(claves: string[], nombre: string, url: string): void {
  for (const c of claves) WEBS[normalizar(c)] = { nombre, url }
}
web(['youtube', 'yutub', 'you tube'], 'YouTube', 'https://www.youtube.com')
web(['youtube music'], 'YouTube Music', 'https://music.youtube.com')
web(['netflix'], 'Netflix', 'https://www.netflix.com')
web(['gmail'], 'Gmail', 'https://mail.google.com')
web(['google'], 'Google', 'https://www.google.com')
web(['google maps', 'maps'], 'Google Maps', 'https://www.google.com/maps')
web(['facebook', 'face'], 'Facebook', 'https://www.facebook.com')
web(['instagram'], 'Instagram', 'https://www.instagram.com')
web(['tiktok', 'tik tok'], 'TikTok', 'https://www.tiktok.com')
web(['twitter', 'x'], 'X (Twitter)', 'https://x.com')
web(['whatsapp web'], 'WhatsApp Web', 'https://web.whatsapp.com')
web(['chatgpt'], 'ChatGPT', 'https://chatgpt.com')
web(['disney plus', 'disney+', 'disney'], 'Disney+', 'https://www.disneyplus.com')
web(['prime video', 'amazon prime'], 'Prime Video', 'https://www.primevideo.com')
web(['mercado libre', 'mercadolibre'], 'Mercado Libre', 'https://www.mercadolibre.com.co')

/** Puntuación de coincidencia difusa entre lo pedido y el nombre de una app */
export function puntuarApp(consulta: string, nombre: string): number {
  const q = normalizar(consulta)
  const n = normalizar(nombre)
  if (!q || !n) return 0
  if (/desinstal|uninstall|readme|leeme|ayuda|help/.test(n)) return 0
  if (n === q) return 100
  if (n.startsWith(q)) return 85 - Math.min(20, n.length - q.length) / 2
  if (n.includes(q)) return 70 - Math.min(20, n.length - q.length) / 2
  const palabras = q.split(' ')
  if (palabras.every((p) => n.includes(p))) return 55
  const coinciden = palabras.filter((p) => p.length > 2 && n.split(' ').some((w) => w.startsWith(p))).length
  return coinciden ? (35 * coinciden) / palabras.length : 0
}

function crearHerramientasApps(entorno: Entorno, inventario: InventarioApps): Herramienta[] {
  const listarApps = (signal: AbortSignal): Promise<AppInstalada[]> => inventario.listar(signal)
  const lanzarApp = async (app: AppInstalada, signal: AbortSignal): Promise<void> => {
    if (app.tipo === 'lnk' || app.tipo === 'exe') {
      await ejecutarPowerShell(entorno.ejecutor, `Start-Process -FilePath ${literalPs(app.AppID)}`, { signal, timeoutMs: 15_000 })
      return
    }
    // explorer.exe devuelve código 1 aunque funcione, así que no se comprueba el código
    await entorno.ejecutor('explorer.exe', [`shell:AppsFolder\\${app.AppID}`], { signal, timeoutMs: 15_000 })
  }
  const lanzarExe = async (exe: string, signal: AbortSignal): Promise<void> => {
    await ejecutarPowerShell(entorno.ejecutor, `Start-Process -FilePath ${literalPs(exe)}`, { signal, timeoutMs: 15_000 })
  }

  return [
    {
      name: 'abrir_aplicacion',
      description:
        'Abre una aplicación instalada en Windows por su nombre (p. ej. "bloc de notas", "calculadora", "navegador", "explorador", ' +
        '"configuración", "spotify", "vscode", "word", "excel", "chrome", "whatsapp"). Busca en el menú Inicio y en las apps de la Tienda.',
      parameters: {
        type: 'object',
        properties: { nombre: { type: 'string', description: 'Nombre de la aplicación tal como lo diría el usuario', minLength: 1, maxLength: 100 } },
        required: ['nombre']
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 30_000,
      resumen: (a) => `Abrir la aplicación «${String(a['nombre'])}»`,
      async run(args, { signal }) {
        if (entorno.plataforma !== 'win32') return fallo(SOLO_WINDOWS)
        const pedido = String(args['nombre']).trim()
        const clave = normalizar(pedido)
        const al = Object.hasOwn(ALIAS, clave) ? ALIAS[clave] : undefined
        const errores: string[] = []
        let apps: AppInstalada[] | null = null
        const mejorDelInicio = async (nombre: string): Promise<AppInstalada | null> => {
          try {
            apps ??= await listarApps(signal)
          } catch (e) {
            errores.push((e as Error).message)
            apps = []
          }
          let mejor: { app: AppInstalada; p: number } | null = null
          for (const app of apps) {
            const p = puntuarApp(nombre, app.Name)
            if (p > (mejor?.p ?? 0)) mejor = { app, p }
          }
          return mejor && mejor.p >= 50 ? mejor.app : null
        }

        if (al) {
          if (al.inicio) {
            const app = await mejorDelInicio(al.inicio)
            if (app) {
              await lanzarApp(app, signal)
              return ok(`Abrí ${al.nombre}.`)
            }
          }
          if (al.uri) {
            await entorno.electron.abrirExterno(al.uri)
            return ok(`Abrí ${al.nombre}.`)
          }
          for (const exe of al.exe ?? []) {
            try {
              await lanzarExe(exe, signal)
              return ok(`Abrí ${al.nombre}.`)
            } catch (e) {
              errores.push((e as Error).message)
            }
          }
        }
        const app = await mejorDelInicio(pedido)
        if (app) {
          await lanzarApp(app, signal)
          return ok(`Abrí ${app.Name}.`)
        }
        // «abre YouTube»: no es una app instalada sino una web
        const w = Object.hasOwn(WEBS, clave) ? WEBS[clave] : undefined
        const url = w?.url ?? (/^[\w-]+(\.[\w-]+)+$/.test(pedido) ? normalizarUrl(pedido) : null)
        if (url) {
          await entorno.electron.abrirExterno(url)
          return ok(`Abrí ${w?.nombre ?? new URL(url).hostname} en el navegador.`)
        }
        // ¿se parece a algo instalado? («abre el fotochop» → Photoshop)
        const parecidas = ((apps as AppInstalada[] | null) ?? [])
          .map((a) => ({ a, p: puntuarApp(pedido, a.Name) }))
          .filter((x) => x.p >= 10)
          .sort((x, y) => y.p - x.p)
          .slice(0, 3)
          .map((x) => x.a.Name)
        return fallo(
          `No encontré ninguna aplicación llamada «${pedido}» instalada en este equipo.` +
            (parecidas.length ? ` Las más parecidas son: ${parecidas.join(', ')}.` : ' Puedes consultar aplicaciones_instaladas para ver lo que hay.') +
            (errores.length ? ' Detalle: ' + errores[0] : '')
        )
      }
    },
    {
      name: 'aplicaciones_instaladas',
      description:
        'Lista las aplicaciones instaladas en el equipo (menú Inicio, Tienda y programas instalados). Úsala si el usuario pregunta qué tiene ' +
        'instalado, si tiene cierta app, o para saber el nombre exacto antes de abrir algo. Con «filtro» devuelve solo las que coinciden.',
      parameters: {
        type: 'object',
        properties: { filtro: { type: 'string', description: 'Texto a buscar en el nombre (opcional), p. ej. "adobe" o "juego"', maxLength: 60 } },
        required: []
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 40_000,
      async run(args, { signal }) {
        if (entorno.plataforma !== 'win32') return fallo(SOLO_WINDOWS)
        const apps = await inventario.refrescar(signal).catch(() => inventario.listar(signal))
        const filtro = normalizar(String(args['filtro'] ?? ''))
        const lista = filtro ? apps.filter((a) => puntuarApp(filtro, a.Name) >= 35 || normalizar(a.Name).includes(filtro)) : apps
        if (!lista.length) return ok(filtro ? `No hay ninguna aplicación instalada que coincida con «${String(args['filtro'])}».` : 'No pude leer las aplicaciones instaladas.')
        const destacadas = appsDestacadas(apps)
        const nombres = lista.map((a) => a.Name)
        const LIMITE = 150
        return ok(
          (filtro ? `Coinciden ${lista.length}: ` : `Hay ${lista.length} aplicaciones instaladas${destacadas.length ? ` (destacadas: ${destacadas.join(', ')})` : ''}. Todas: `) +
            nombres.slice(0, LIMITE).join(', ') +
            (nombres.length > LIMITE ? ` y ${nombres.length - LIMITE} más.` : '.'),
          { total: lista.length, nombres: nombres.slice(0, 500) }
        )
      }
    }
  ]
}

/* ───────────────────────── Web ───────────────────────── */

export function normalizarUrl(entrada: string): string | null {
  let s = entrada.trim()
  if (!s) return null
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    // "youtube.com" → https://youtube.com ; algo sin punto no es una URL
    if (!/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) && !/^localhost(:\d+)?(\/.*)?$/i.test(s)) return null
    s = 'https://' + s
  }
  try {
    const u = new URL(s)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    return u.toString()
  } catch {
    return null
  }
}

const MOTORES: Record<string, (q: string) => string> = {
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  youtube: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
  wikipedia: (q) => `https://es.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  maps: (q) => `https://www.google.com/maps/search/${encodeURIComponent(q)}`
}

function crearHerramientasWeb(entorno: Entorno): Herramienta[] {
  return [
    {
      name: 'abrir_url',
      description: 'Abre una página web (http/https) en el navegador predeterminado. Usa una URL completa o un dominio como "youtube.com".',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'Dirección web', minLength: 3, maxLength: 2000 } }, required: ['url'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const url = normalizarUrl(String(args['url']))
        if (!url) return fallo('La dirección no es una URL web válida (solo se permiten http y https).')
        await entorno.electron.abrirExterno(url)
        return ok(`Abrí ${new URL(url).hostname} en el navegador.`)
      }
    },
    {
      name: 'buscar_web',
      description: 'Busca algo en internet abriendo el navegador con los resultados. Motores: google (por defecto), youtube, wikipedia, bing, duckduckgo, maps.',
      parameters: {
        type: 'object',
        properties: {
          consulta: { type: 'string', description: 'Qué buscar', minLength: 1, maxLength: 500 },
          motor: { type: 'string', enum: Object.keys(MOTORES), default: 'google', description: 'Dónde buscar' }
        },
        required: ['consulta']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const m = String(args['motor'] ?? 'google')
        const motor = (Object.hasOwn(MOTORES, m) ? MOTORES[m] : undefined) ?? MOTORES['google']!
        await entorno.electron.abrirExterno(motor(String(args['consulta'])))
        return ok(`Busqué «${String(args['consulta'])}» en ${String(args['motor'] ?? 'google')}.`)
      }
    }
  ]
}

/* ───────────────────────── Carpetas y archivos ───────────────────────── */

export const CARPETAS_CONOCIDAS = ['documentos', 'descargas', 'escritorio', 'imagenes', 'musica', 'videos', 'inicio'] as const

function rutaConocida(entorno: Entorno, nombre: string): string | null {
  const n = normalizar(nombre).replace(/^mis? /, '')
  const mapa: Record<string, string> = {
    documentos: entorno.rutas.documentos,
    descargas: entorno.rutas.descargas,
    escritorio: entorno.rutas.escritorio,
    imagenes: entorno.rutas.imagenes,
    fotos: entorno.rutas.imagenes,
    musica: entorno.rutas.musica,
    videos: entorno.rutas.videos,
    inicio: entorno.rutas.inicio,
    usuario: entorno.rutas.inicio,
    'carpeta personal': entorno.rutas.inicio
  }
  return mapa[n] ?? null
}

const IGNORAR_DIRS = new Set(['node_modules', '.git', 'appdata', '$recycle.bin', 'system volume information', '.cache', '__pycache__', '.venv'])

export interface OpcionesBusqueda {
  raices: string[]
  consulta: string
  extension?: string
  maxResultados?: number
  maxEntradas?: number
  maxProfundidad?: number
  signal?: AbortSignal
}

/** Búsqueda de archivos por nombre (sin acentos ni mayúsculas) con límites de profundidad y de entradas. */
export async function buscarArchivos(o: OpcionesBusqueda): Promise<{ rutas: string[]; truncado: boolean }> {
  const q = normalizar(o.consulta)
  const ext = o.extension ? '.' + o.extension.replace(/^\./, '').toLowerCase() : null
  const maxRes = o.maxResultados ?? 25
  const maxEntradas = o.maxEntradas ?? 20_000
  const maxProf = o.maxProfundidad ?? 6
  const rutas: string[] = []
  let vistas = 0
  let truncado = false
  const cola: { dir: string; prof: number }[] = o.raices.map((d) => ({ dir: d, prof: 0 }))
  while (cola.length && rutas.length < maxRes) {
    if (o.signal?.aborted) break
    const { dir, prof } = cola.shift()!
    let d
    try {
      d = await opendir(dir)
    } catch {
      continue
    }
    try {
      for await (const e of d) {
        if (++vistas > maxEntradas) {
          truncado = true
          break
        }
        const nombre = e.name
        if (nombre.startsWith('.') || nombre.startsWith('~$')) continue
        const ruta = join(dir, nombre)
        if (e.isDirectory()) {
          if (!IGNORAR_DIRS.has(nombre.toLowerCase()) && prof < maxProf) cola.push({ dir: ruta, prof: prof + 1 })
          if (!ext && q && normalizar(nombre).includes(q)) rutas.push(ruta + sep)
        } else if (e.isFile()) {
          if (ext && extname(nombre).toLowerCase() !== ext) continue
          if (!q || normalizar(basename(nombre, extname(nombre))).includes(q) || normalizar(nombre).includes(q)) rutas.push(ruta)
        }
        if (rutas.length >= maxRes) {
          truncado = true
          break
        }
      }
    } finally {
      await d.close().catch(() => undefined)
    }
    if (vistas > maxEntradas) break
  }
  return { rutas, truncado }
}

function crearHerramientasArchivos(entorno: Entorno): Herramienta[] {
  return [
    {
      name: 'abrir_carpeta',
      description:
        'Abre una carpeta en el Explorador. Acepta nombres conocidos (documentos, descargas, escritorio, imagenes, musica, videos, inicio) o una ruta absoluta a una carpeta existente.',
      parameters: { type: 'object', properties: { carpeta: { type: 'string', description: 'Nombre conocido o ruta absoluta', minLength: 1, maxLength: 500 } }, required: ['carpeta'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const pedido = String(args['carpeta']).trim()
        const ruta = rutaConocida(entorno, pedido) ?? (isAbsolute(pedido) ? resolve(pedido) : null)
        if (!ruta) return fallo(`No sé qué carpeta es «${pedido}». Usa un nombre conocido (${CARPETAS_CONOCIDAS.join(', ')}) o una ruta completa.`)
        let info
        try {
          info = await stat(ruta)
        } catch {
          return fallo(`La carpeta «${ruta}» no existe.`)
        }
        // seguridad: abrir un archivo podría ejecutarlo; solo se abren carpetas
        if (!info.isDirectory()) return fallo('Eso no es una carpeta; solo puedo abrir carpetas.')
        const error = await entorno.electron.abrirRuta(ruta)
        if (error) return fallo(`No se pudo abrir la carpeta: ${error}`)
        return ok(`Abrí la carpeta ${ruta}.`)
      }
    },
    {
      name: 'buscar_archivos',
      description:
        'Busca archivos o carpetas por nombre dentro de las carpetas del usuario (documentos, descargas, escritorio, imagenes, musica, videos). Devuelve hasta 25 rutas.',
      parameters: {
        type: 'object',
        properties: {
          consulta: { type: 'string', description: 'Parte del nombre del archivo', maxLength: 200 },
          extension: { type: 'string', description: 'Extensión opcional, p. ej. pdf, docx, jpg', maxLength: 10 },
          carpeta: { type: 'string', description: 'Carpeta donde buscar (por defecto en todas las del usuario)', maxLength: 500 }
        },
        required: ['consulta']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 25_000,
      async run(args, { signal }) {
        const consulta = String(args['consulta'] ?? '').trim()
        const extension = args['extension'] ? String(args['extension']).trim() : undefined
        if (!consulta && !extension) return fallo('Indica qué nombre o extensión buscar.')
        let raices: string[]
        if (args['carpeta']) {
          const c = String(args['carpeta'])
          const r = rutaConocida(entorno, c) ?? (isAbsolute(c) ? resolve(c) : null)
          if (!r) return fallo(`No reconozco la carpeta «${c}».`)
          // la búsqueda se limita a la carpeta personal del usuario
          const rel = relative(resolve(entorno.rutas.inicio).toLowerCase(), resolve(r).toLowerCase())
          if (rel.startsWith('..') || isAbsolute(rel)) return fallo('Solo puedo buscar dentro de las carpetas del usuario.')
          raices = [r]
        } else {
          raices = [...new Set([entorno.rutas.escritorio, entorno.rutas.documentos, entorno.rutas.descargas, entorno.rutas.imagenes, entorno.rutas.musica, entorno.rutas.videos])]
        }
        const { rutas, truncado } = await buscarArchivos({ raices, consulta, extension, signal })
        if (!rutas.length) return ok(`No encontré archivos que coincidan con «${consulta || '*.' + extension}».`)
        return ok(`Encontré ${rutas.length}${truncado ? ' (búsqueda limitada)' : ''}:\n${rutas.join('\n')}`, { rutas })
      }
    }
  ]
}

export function herramientasSistema({ entorno, settings }: DependenciasIntegradas): Herramienta[] {
  const inventario = crearInventarioApps(entorno, settings?.dataDir)
  establecerInventario(inventario)
  // se lee el equipo al poco de arrancar (sin bloquear) para que el cerebro sepa qué hay instalado
  if (entorno.plataforma === 'win32' && !process.env['VITEST']) {
    const t = setTimeout(() => void inventario.refrescar().catch(() => undefined), 10_000)
    t.unref?.()
  }
  return [...crearHerramientasApps(entorno, inventario), ...crearHerramientasWeb(entorno), ...crearHerramientasArchivos(entorno)]
}

/** Rutas por defecto del usuario si Electron no está disponible */
export function rutasPorDefecto(): Entorno['rutas'] {
  const h = homedir()
  return {
    inicio: h,
    documentos: join(h, 'Documents'),
    descargas: join(h, 'Downloads'),
    escritorio: join(h, 'Desktop'),
    imagenes: join(h, 'Pictures'),
    musica: join(h, 'Music'),
    videos: join(h, 'Videos')
  }
}
