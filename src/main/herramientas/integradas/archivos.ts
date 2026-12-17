/**
 * Crear y editar archivos de texto del usuario (documentos, escritorio, descargas…).
 *
 * Seguridad:
 *  - solo dentro de la carpeta personal del usuario (nunca Windows, Archivos de programa, AppData);
 *  - solo formatos de texto (txt, md, csv, json, html, código…): nada de ejecutables ni scripts de sistema;
 *  - crear nunca sobrescribe (si existe, se numera); editar pide confirmación (riesgo moderado) y
 *    guarda una copia «.bak» antes de reemplazar contenido.
 */
import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { normalizar } from '../../memoria/texto'
import { fallo, ok, type DependenciasIntegradas, type Entorno, type Herramienta } from '../tipos'
import { nombreArchivoSeguro } from './personal'

/** extensiones de texto que se pueden crear o editar */
export const EXTENSIONES_TEXTO = new Set([
  'txt', 'md', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'html', 'htm', 'css', 'js', 'ts', 'jsx', 'tsx', 'py', 'java', 'c', 'cpp', 'h', 'cs',
  'go', 'rs', 'php', 'rb', 'sql', 'ini', 'log', 'srt', 'tex', 'svg'
])
const MAX_BYTES = 2_000_000

/**
 * Carpeta del usuario a partir de lo que dice el modelo: «documentos», «escritorio», una subcarpeta como
 * «escritorio/Prueba Zenpas» o el nombre de una carpeta que ya existe en el escritorio, documentos o
 * descargas («Prueba Zenpas»). Caso real: «crea una carpeta y dentro una nota» dejaba la nota fuera.
 */
export function carpetaBase(entorno: Entorno, nombre: string | undefined): string | null {
  const mapa: Record<string, string> = {
    documentos: entorno.rutas.documentos,
    escritorio: entorno.rutas.escritorio,
    descargas: entorno.rutas.descargas,
    imagenes: entorno.rutas.imagenes,
    musica: entorno.rutas.musica,
    videos: entorno.rutas.videos,
    inicio: entorno.rutas.inicio
  }
  const bruto = String(nombre ?? 'documentos').trim()
  const directa = mapa[normalizar(bruto).replace(/^mis? /, '')]
  if (directa) return directa
  // ruta completa dentro de la carpeta personal
  if (isAbsolute(bruto)) return rutaPermitida(entorno, bruto) ? resolve(bruto) : null
  const partes = bruto.split(/[\\/]+/).map((p) => p.trim()).filter(Boolean)
  if (!partes.length) return null
  const primera = mapa[normalizar(partes[0]!).replace(/^mis? /, '').replace(/^(?:el|la) /, '')]
  const resto = (primera ? partes.slice(1) : partes).map((p) => nombreArchivoSeguro(p, 100)).filter(Boolean)
  if (primera) {
    const r = join(primera, ...resto)
    return rutaPermitida(entorno, r) ? r : null
  }
  // solo el nombre de una carpeta: la que ya exista (escritorio primero, que es donde suele crearlas)
  for (const raiz of [entorno.rutas.escritorio, entorno.rutas.documentos, entorno.rutas.descargas, entorno.rutas.inicio]) {
    const r = join(raiz, ...resto)
    if (resto.length && existsSync(r) && rutaPermitida(entorno, r)) return r
  }
  return null
}

/** ¿`ruta` está dentro de la carpeta personal y fuera de AppData? */
export function rutaPermitida(entorno: Entorno, ruta: string): boolean {
  const casa = resolve(entorno.rutas.inicio)
  const r = resolve(ruta)
  const rel = relative(casa, r)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false
  return !/^(appdata|\.ssh|\.gnupg|\.aws|\.config)([\\/]|$)/i.test(rel)
}

function extensionDe(nombre: string): string {
  return extname(nombre).replace(/^\./, '').toLowerCase()
}

/** Resuelve una ruta escrita por el modelo: completa, relativa a una carpeta conocida o solo un nombre. */
function resolverRuta(entorno: Entorno, ruta: string, carpeta?: string): string | null {
  const limpia = ruta.trim().replace(/^["']|["']$/g, '')
  if (!limpia) return null
  if (isAbsolute(limpia)) return normalize(limpia)
  // «escritorio/Prueba Zenpas» en la ruta: manda la carpeta de la ruta (caso real: buscó en
  // «Desktop\escritorio\Prueba Zenpas» y respondió «No encontré la carpeta»)
  const primera = normalizar(limpia.split(/[\\/]+/)[0] ?? '').replace(/^mis? /, '')
  if (/[\\/]/.test(limpia) && BASES.has(primera)) return carpetaBase(entorno, limpia)
  const base = carpetaBase(entorno, carpeta)
  return base ? join(base, limpia) : null
}
const BASES = new Set(['documentos', 'escritorio', 'descargas', 'imagenes', 'musica', 'videos', 'inicio'])

/** extensiones que no se crean por renombrado (convertiría un documento en algo ejecutable) */
const EXTENSIONES_PELIGROSAS = /^(exe|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|lnk|reg|dll|sys|cpl|hta|jar)$/i

/** carpetas principales del usuario (Documentos, Escritorio…): nunca se borran ni se renombran */
function esCarpetaPrincipal(entorno: Entorno, ruta: string): boolean {
  const r = resolve(ruta).toLowerCase()
  return Object.values(entorno.rutas)
    .filter((x): x is string => typeof x === 'string')
    .some((x) => resolve(x).toLowerCase() === r)
}

/**
 * Busca el archivo o carpeta que el usuario nombró: la ruta exacta o, si no existe, el único elemento
 * de la carpeta cuyo nombre empieza igual sin importar mayúsculas, tildes ni extensión
 * («borra el informe» → «Informe final.docx»).
 */
export async function encontrarElemento(entorno: Entorno, ruta: string, carpeta?: string): Promise<{ ruta: string } | { error: string }> {
  const r = resolverRuta(entorno, ruta, carpeta)
  if (!r) return { error: `No sé qué carpeta es «${String(carpeta)}». Usa documentos, escritorio o descargas.` }
  if (existsSync(r)) return { ruta: r }
  // sin carpeta dicha: también se mira en el escritorio y en descargas («borra la carpeta Prueba»)
  if (!carpeta && !isAbsolute(ruta.trim()) && !/[\\/]/.test(ruta.trim())) {
    for (const raiz of [entorno.rutas.escritorio, entorno.rutas.descargas]) {
      const otra = join(raiz, ruta.trim())
      if (existsSync(otra)) return { ruta: otra }
    }
  }
  const dir = dirname(r)
  const buscado = normalizar(basename(r)).replace(/\.[a-z0-9]{1,5}$/, '')
  let nombres: string[] = []
  try {
    nombres = await readdir(dir)
  } catch {
    return { error: `No encontré la carpeta ${dir}.` }
  }
  const sinExt = (n: string): string => normalizar(n).replace(/\.[a-z0-9]{1,5}$/, '')
  const exactos = nombres.filter((n) => sinExt(n) === buscado)
  const parecidos = exactos.length ? exactos : nombres.filter((n) => sinExt(n).startsWith(buscado))
  if (parecidos.length === 1) return { ruta: join(dir, parecidos[0]!) }
  if (parecidos.length > 1) return { error: `Hay varios parecidos en ${dir}: ${parecidos.slice(0, 6).join(', ')}. ¿Cuál?` }
  return { error: `No encontré «${basename(r)}» en ${dir}.` }
}

export function herramientasArchivos({ entorno }: DependenciasIntegradas): Herramienta[] {
  return [
    {
      name: 'crear_archivo',
      description:
        'Crea un archivo de texto nuevo (txt, md, csv, json, html, código…) con el contenido indicado en una carpeta del usuario ' +
        '(documentos por defecto, escritorio o descargas). Nunca sobrescribe: si ya existe, añade un número. Devuelve la ruta.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre con extensión, p. ej. "lista de compras.txt" o "informe.md"' },
          contenido: { type: 'string', maxLength: 500_000 },
          carpeta: {
            type: 'string',
            description: 'documentos (por defecto), escritorio, descargas… o una subcarpeta: "escritorio/Proyecto X". Si acabas de crear una carpeta, pon aquí su ruta para que el archivo quede dentro.',
            maxLength: 300
          },
          abrir: { type: 'boolean', default: false, description: 'Abrir el archivo al crearlo' }
        },
        required: ['nombre', 'contenido']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const base = carpetaBase(entorno, args['carpeta'] as string | undefined)
        if (!base) return fallo(`No sé qué carpeta es «${String(args['carpeta'])}». Usa documentos, escritorio o descargas.`)
        let nombre = String(args['nombre']).trim()
        let ext = extensionDe(nombre)
        if (!ext) {
          ext = 'txt'
          nombre += '.txt'
        }
        if (!EXTENSIONES_TEXTO.has(ext)) return fallo(`Solo puedo crear archivos de texto (txt, md, csv, json, html, código…), no «.${ext}».`)
        const sinExt = nombreArchivoSeguro(nombre.slice(0, -(ext.length + 1)), 100)
        await mkdir(base, { recursive: true })
        let ruta = join(base, `${sinExt}.${ext}`)
        for (let i = 2; existsSync(ruta) && i < 1000; i++) ruta = join(base, `${sinExt} (${i}).${ext}`)
        if (!rutaPermitida(entorno, ruta)) return fallo('Esa carpeta no está permitida.')
        await writeFile(ruta, String(args['contenido'] ?? ''), { encoding: 'utf8', flag: 'wx' })
        if (args['abrir']) await entorno.electron.abrirRuta(ruta)
        else entorno.electron.mostrarTrabajo?.(ruta, 'abrir')
        return ok(`Creé el archivo ${ruta}`, { ruta })
      }
    },
    {
      name: 'crear_carpeta',
      description: 'Crea una carpeta nueva dentro de documentos (por defecto), escritorio, descargas, imágenes, música o vídeos.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre de la carpeta, p. ej. "Facturas 2026"' },
          carpeta: { type: 'string', maxLength: 300, description: 'Dónde crearla: documentos (por defecto), escritorio, descargas… o dentro de otra: "escritorio/Proyectos"' }
        },
        required: ['nombre']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const base = carpetaBase(entorno, args['carpeta'] as string | undefined)
        if (!base) return fallo(`No sé qué carpeta es «${String(args['carpeta'])}». Usa documentos, escritorio o descargas.`)
        const nombre = nombreArchivoSeguro(String(args['nombre']).trim(), 100)
        if (!nombre) return fallo('Necesito un nombre para la carpeta.')
        const ruta = join(base, nombre)
        if (!rutaPermitida(entorno, ruta)) return fallo('Esa carpeta no está permitida.')
        if (existsSync(ruta)) return ok(`La carpeta ${ruta} ya existía.`, { ruta })
        await mkdir(ruta, { recursive: true })
        entorno.electron.mostrarTrabajo?.(ruta, 'señalar')
        return ok(`Creé la carpeta ${ruta}. Para guardar algo dentro, usa esa ruta como «carpeta» en crear_archivo o crear_nota.`, { ruta })
      }
    },
    {
      name: 'renombrar_archivo',
      description:
        'Cambia el nombre de un archivo o carpeta del usuario y, si se indica, lo mueve a otra carpeta (documentos, escritorio, descargas…). ' +
        'Si el nombre nuevo no lleva extensión, conserva la original. Nunca sobrescribe otro archivo.',
      parameters: {
        type: 'object',
        properties: {
          ruta: { type: 'string', minLength: 1, maxLength: 500, description: 'Ruta completa o nombre actual (p. ej. "informe.docx")' },
          carpeta: { type: 'string', maxLength: 40, description: 'Si «ruta» es solo un nombre: dónde está (documentos por defecto, escritorio, descargas…)' },
          nuevo_nombre: { type: 'string', maxLength: 120, description: 'Nombre nuevo (opcional si solo se mueve)' },
          mover_a: { type: 'string', maxLength: 40, description: 'Carpeta de destino si hay que moverlo: documentos, escritorio, descargas…' }
        },
        required: ['ruta']
      },
      risk: 'moderado',
      source: 'integrada',
      resumen: (a) =>
        `${a['nuevo_nombre'] ? `Renombrar «${String(a['ruta'])}» a «${String(a['nuevo_nombre'])}»` : `Mover «${String(a['ruta'])}»`}${a['mover_a'] ? ` a ${String(a['mover_a'])}` : ''}`,
      async run(args) {
        const encontrado = await encontrarElemento(entorno, String(args['ruta']), args['carpeta'] as string | undefined)
        if ('error' in encontrado) return fallo(encontrado.error)
        const origen = encontrado.ruta
        if (!rutaPermitida(entorno, origen) || esCarpetaPrincipal(entorno, origen)) return fallo('Ese archivo o carpeta no lo puedo cambiar (solo dentro de tu carpeta personal y nunca las carpetas principales).')
        const destinoDir = args['mover_a'] ? carpetaBase(entorno, String(args['mover_a'])) : dirname(origen)
        if (!destinoDir) return fallo(`No sé qué carpeta es «${String(args['mover_a'])}». Usa documentos, escritorio o descargas.`)
        const extOrigen = extname(origen)
        const esCarpeta = (await stat(origen)).isDirectory()
        let nombre = String(args['nuevo_nombre'] ?? '').trim() || basename(origen)
        if (!esCarpeta && !extname(nombre) && extOrigen) nombre += extOrigen
        const extNueva = extensionDe(nombre)
        if (extNueva && EXTENSIONES_PELIGROSAS.test(extNueva) && extNueva !== extensionDe(origen)) return fallo(`Por seguridad no cambio un archivo a «.${extNueva}».`)
        const destino = join(destinoDir, nombreArchivoSeguro(nombre, 120))
        if (!rutaPermitida(entorno, destino)) return fallo('Esa carpeta de destino no está permitida.')
        if (resolve(destino) === resolve(origen)) return ok('Ya tenía ese nombre.', { ruta: origen })
        if (existsSync(destino) && resolve(destino).toLowerCase() !== resolve(origen).toLowerCase()) return fallo(`Ya existe ${destino}; elige otro nombre.`)
        await mkdir(destinoDir, { recursive: true })
        await rename(origen, destino).catch(async (e: NodeJS.ErrnoException) => {
          // otra unidad: copiar y mandar el original a la papelera
          if (e.code !== 'EXDEV' || esCarpeta) throw e
          await copyFile(origen, destino)
          await entorno.electron.aPapelera(origen)
        })
        entorno.electron.mostrarTrabajo?.(destino, 'señalar')
        return ok(`Listo: ${basename(origen)} ahora es ${destino}`, { origen, ruta: destino })
      }
    },
    {
      name: 'eliminar_archivo',
      description:
        'Manda a la papelera de reciclaje un archivo o carpeta del usuario (se puede recuperar desde la papelera). ' +
        'Siempre pide confirmación. Acepta la ruta completa o el nombre dentro de una carpeta conocida.',
      parameters: {
        type: 'object',
        properties: {
          ruta: { type: 'string', minLength: 1, maxLength: 500, description: 'Ruta completa o nombre (p. ej. "borrador.txt")' },
          carpeta: { type: 'string', maxLength: 40, description: 'Si «ruta» es solo un nombre: dónde está (documentos por defecto, escritorio, descargas…)' }
        },
        required: ['ruta']
      },
      risk: 'peligroso',
      source: 'integrada',
      resumen: (a) => `Enviar a la papelera «${String(a['ruta'])}»${a['carpeta'] ? ` (${String(a['carpeta'])})` : ''}`,
      async run(args) {
        const encontrado = await encontrarElemento(entorno, String(args['ruta']), args['carpeta'] as string | undefined)
        if ('error' in encontrado) return fallo(encontrado.error)
        const ruta = encontrado.ruta
        if (!rutaPermitida(entorno, ruta) || esCarpetaPrincipal(entorno, ruta)) return fallo('Eso no lo puedo borrar (solo archivos dentro de tu carpeta personal y nunca las carpetas principales).')
        await entorno.electron.aPapelera(ruta)
        entorno.electron.mostrarTrabajo?.(ruta, 'carpeta')
        return ok(`Mandé ${basename(ruta)} a la papelera de reciclaje. Si fue un error, puedes recuperarlo desde ahí.`, { ruta })
      }
    },
    {
      name: 'editar_archivo',
      description:
        'Modifica un archivo de texto del usuario: "añadir" escribe al final, "reemplazar_texto" cambia un fragmento por otro y ' +
        '"reescribir" sustituye todo el contenido (se guarda una copia .bak). Acepta la ruta completa o el nombre dentro de una carpeta conocida.',
      parameters: {
        type: 'object',
        properties: {
          ruta: { type: 'string', minLength: 1, maxLength: 500, description: 'Ruta completa o nombre del archivo (p. ej. "lista de compras.txt")' },
          carpeta: { type: 'string', maxLength: 40, description: 'Si «ruta» es solo un nombre: documentos (por defecto), escritorio, descargas…' },
          modo: { type: 'string', enum: ['añadir', 'reemplazar_texto', 'reescribir'] },
          texto: { type: 'string', maxLength: 500_000, description: 'Texto a añadir, texto nuevo o contenido completo' },
          buscar: { type: 'string', maxLength: 20_000, description: 'Solo con reemplazar_texto: el fragmento exacto a cambiar' }
        },
        required: ['ruta', 'modo', 'texto']
      },
      risk: 'moderado',
      source: 'integrada',
      resumen: (a) => `${a['modo'] === 'añadir' ? 'Añadir texto a' : a['modo'] === 'reescribir' ? 'Reescribir' : 'Cambiar texto en'} «${String(a['ruta'])}»`,
      async run(args) {
        const ruta = resolverRuta(entorno, String(args['ruta']), args['carpeta'] as string | undefined)
        if (!ruta) return fallo('No entendí la ruta del archivo.')
        if (!rutaPermitida(entorno, ruta)) return fallo('Solo puedo editar archivos dentro de tu carpeta personal (Documentos, Escritorio, Descargas…).')
        if (!EXTENSIONES_TEXTO.has(extensionDe(ruta))) return fallo('Solo puedo editar archivos de texto (txt, md, csv, json, html, código…).')
        const modo = String(args['modo'])
        const texto = String(args['texto'] ?? '')
        let actual = ''
        try {
          const info = await stat(ruta)
          if (info.size > MAX_BYTES) return fallo('El archivo es demasiado grande para editarlo aquí.')
          actual = await readFile(ruta, 'utf8')
        } catch {
          if (modo !== 'añadir' && modo !== 'reescribir') return fallo(`No encontré el archivo ${ruta}.`)
          await mkdir(dirname(ruta), { recursive: true })
        }
        let nuevo: string
        if (modo === 'añadir') nuevo = actual + (actual && !actual.endsWith('\n') ? '\n' : '') + texto
        else if (modo === 'reescribir') nuevo = texto
        else if (modo === 'reemplazar_texto') {
          const buscar = String(args['buscar'] ?? '')
          if (!buscar) return fallo('Para reemplazar texto necesito el fragmento a buscar («buscar»).')
          const veces = actual.split(buscar).length - 1
          if (!veces) return fallo('No encontré ese fragmento en el archivo.')
          nuevo = actual.split(buscar).join(texto)
        } else return fallo(`Modo desconocido «${modo}».`)
        if (actual && modo !== 'añadir') await copyFile(ruta, `${ruta}.bak`).catch(() => undefined)
        await writeFile(ruta, nuevo, 'utf8')
        entorno.electron.mostrarTrabajo?.(ruta, 'abrir')
        return ok(`Listo: ${modo === 'añadir' ? 'añadí el texto a' : 'actualicé'} ${ruta}`, { ruta })
      }
    }
  ]
}
