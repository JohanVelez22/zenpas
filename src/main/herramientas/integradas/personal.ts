/** Notas en Documentos y memoria a largo plazo del asistente. */
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { normalizar } from '../../memoria/texto'
import { fallo, ok, type DependenciasIntegradas, type Herramienta } from '../tipos'
import { carpetaBase } from './archivos'

const RESERVADOS = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** Nombre de archivo válido en Windows (sin caracteres prohibidos ni nombres reservados) */
export function nombreArchivoSeguro(titulo: string, max = 60): string {
  let s = titulo
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, max)
    .trim()
  if (!s || RESERVADOS.test(s)) s = `nota ${s}`.trim()
  return s
}

export function herramientasPersonales({ entorno, memory, settings }: DependenciasIntegradas): Herramienta[] {
  return [
    {
      name: 'crear_nota',
      description:
        'Guarda una nota en un archivo Markdown (por defecto en Documentos\\Zenpas\\Notas). Si el usuario dice dónde ' +
        '(«en el escritorio», «dentro de la carpeta X»), pon esa carpeta en «carpeta», p. ej. "escritorio/Prueba Zenpas". Devuelve la ruta.',
      parameters: {
        type: 'object',
        properties: {
          titulo: { type: 'string', minLength: 1, maxLength: 120 },
          contenido: { type: 'string', minLength: 1, maxLength: 50_000 },
          abrir: { type: 'boolean', default: false, description: 'Abrir la nota al guardarla' },
          carpeta: { type: 'string', maxLength: 300, description: 'Dónde guardarla si el usuario lo dice: escritorio, documentos, "escritorio/Carpeta"…' }
        },
        required: ['titulo', 'contenido']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const titulo = String(args['titulo']).trim()
        // caso real: «crea una carpeta con una nota» dejaba la carpeta vacía y la nota en Zenpas\Notas
        let carpeta = join(entorno.rutas.documentos, 'Zenpas', 'Notas')
        if (typeof args['carpeta'] === 'string' && args['carpeta'].trim()) {
          const elegida = carpetaBase(entorno, args['carpeta'])
          if (!elegida) return fallo(`No sé qué carpeta es «${args['carpeta']}». Usa documentos, escritorio o una subcarpeta como "escritorio/Proyecto".`)
          carpeta = elegida
        }
        await mkdir(carpeta, { recursive: true })
        const fecha = new Date(entorno.ahora())
        const dia = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`
        const base = args['carpeta'] ? nombreArchivoSeguro(titulo) : `${dia} ${nombreArchivoSeguro(titulo)}`
        let ruta = join(carpeta, `${base}.md`)
        for (let i = 2; existsSync(ruta) && i < 1000; i++) ruta = join(carpeta, `${base} (${i}).md`)
        const cuerpo = `# ${titulo}\n\n_${fecha.toLocaleString('es-ES')}_\n\n${String(args['contenido']).trim()}\n`
        // 'wx': nunca sobrescribe una nota existente
        await writeFile(ruta, cuerpo, { encoding: 'utf8', flag: 'wx' })
        if (args['abrir']) await entorno.electron.abrirRuta(ruta)
        return ok(`Nota guardada en ${ruta}`, { ruta })
      }
    },
    {
      name: 'recordar',
      description:
        'Guarda en la memoria a largo plazo un dato importante sobre el usuario o sus preferencias (p. ej. "Mi hija se llama Ana", "Prefiere el café sin azúcar"). Escríbelo como un hecho breve en tercera persona.',
      parameters: {
        type: 'object',
        properties: {
          dato: { type: 'string', minLength: 2, maxLength: 1000 },
          etiquetas: { type: 'array', items: { type: 'string' }, maxItems: 10 }
        },
        required: ['dato']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        if (!settings.get().memoryEnabled) return fallo('La memoria está desactivada en los ajustes.')
        const item = memory.add(String(args['dato']), Array.isArray(args['etiquetas']) ? (args['etiquetas'] as string[]) : [])
        return ok(`Lo recordaré: «${item.text}».`, { id: item.id })
      }
    },
    {
      name: 'olvidar',
      description: 'Borra de la memoria a largo plazo los recuerdos que contengan el texto indicado (o el recuerdo con ese id).',
      parameters: { type: 'object', properties: { consulta: { type: 'string', minLength: 2, maxLength: 300, description: 'Texto del recuerdo o su id' } }, required: ['consulta'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const consulta = String(args['consulta']).trim()
        const todos = memory.list()
        const porId = todos.find((i) => i.id === consulta)
        const q = normalizar(consulta)
        const coincidencias = porId ? [porId] : todos.filter((i) => normalizar(i.text).includes(q))
        if (!coincidencias.length) {
          const parecidos = memory.relevant(consulta, 3)
          return fallo(
            parecidos.length
              ? `No encontré un recuerdo exacto. Quizá te refieres a: ${parecidos.map((p) => `«${p.text}» (id ${p.id})`).join('; ')}.`
              : 'No encontré ningún recuerdo parecido.'
          )
        }
        if (coincidencias.length > 10) return fallo(`Coinciden ${coincidencias.length} recuerdos; sé más concreto.`)
        for (const c of coincidencias) memory.remove(c.id)
        return ok(`He olvidado ${coincidencias.length === 1 ? `«${coincidencias[0]!.text}»` : `${coincidencias.length} recuerdos`}.`)
      }
    },
    {
      name: 'buscar_recuerdos',
      description: 'Busca en la memoria a largo plazo lo que se sabe sobre un tema del usuario.',
      parameters: { type: 'object', properties: { consulta: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['consulta'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const r = memory.relevant(String(args['consulta']), 8)
        return ok(r.length ? r.map((i) => `- ${i.text}`).join('\n') : 'No tengo nada guardado sobre eso.')
      }
    }
  ]
}
