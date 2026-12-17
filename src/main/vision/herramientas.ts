/**
 * Herramientas de visión y lectura para el modelo: ver la pantalla, leer su texto (OCR), ver por la
 * cámara, describir una imagen del disco y leer documentos.
 */
import { randomUUID } from 'node:crypto'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { ToolResult } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { fallo, ok, type Entorno, type Herramienta } from '../herramientas/tipos'
import { ErrorDocumento, leerDocumento, resolverRutaUsuario } from './documentos'
import { detectarMime } from './imagen'
import { ocrImagen, type ResultadoOcr } from './ocr'
import type { VisionService } from './servicio'

export const MAX_BYTES_IMAGEN = 20 * 1024 * 1024
const MAX_TEXTO_OCR = 12_000
const PREGUNTA_TRANSCRIBIR =
  'Transcribe todo el texto visible en la imagen, en orden de lectura (de arriba abajo y de izquierda a derecha). Devuelve solo el texto, sin comentarios.'

export interface DependenciasHerramientasVision {
  vision: VisionService
  entorno: Entorno
  settings: SettingsStore
  /** OCR inyectable (pruebas); por defecto el OCR de Windows */
  ocr?: (rutaPng: string, signal?: AbortSignal) => Promise<ResultadoOcr>
}

function mensajeError(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
}

function textoOpcional(v: unknown, max = 1000): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

export function crearHerramientasVision(deps: DependenciasHerramientasVision): Herramienta[] {
  const { vision, entorno, settings } = deps

  const idiomaOcr = (): string => (settings.get().language || 'es').slice(0, 2).toLowerCase()

  const ocr =
    deps.ocr ??
    ((ruta: string, signal?: AbortSignal) => ocrImagen(ruta, { ejecutor: entorno.ejecutor, plataforma: entorno.plataforma, signal, idioma: idiomaOcr() }))

  const describir = async (png: Buffer, pregunta: string, signal: AbortSignal): Promise<ToolResult> => {
    try {
      const texto = await vision.describir(png, pregunta, signal)
      return ok(texto)
    } catch (e) {
      return fallo(mensajeError(e))
    }
  }

  const capturarPantalla = async (): Promise<Buffer | null> => {
    const png = await entorno.electron.capturarPantalla()
    return png && png.length ? png : null
  }

  /** OCR sobre un PNG temporal que se borra siempre al terminar. */
  const ocrDeBuffer = async (png: Buffer, signal: AbortSignal): Promise<ResultadoOcr> => {
    const ruta = join(tmpdir(), `zenpas-ocr-${randomUUID()}.png`)
    await writeFile(ruta, png)
    try {
      return await ocr(ruta, signal)
    } finally {
      await rm(ruta, { force: true }).catch(() => undefined)
    }
  }

  return [
    {
      name: 'ver_pantalla',
      description:
        'Mira la pantalla del usuario (captura de la pantalla principal) y la analiza con un modelo de visión. ' +
        'Úsala cuando el usuario pregunte qué hay en pantalla, pida ayuda con lo que está viendo (un error, una ventana, una web, un gráfico) ' +
        'o diga "mira esto". Para copiar o leer texto literal es mejor leer_pantalla.',
      parameters: {
        type: 'object',
        properties: {
          pregunta: { type: 'string', maxLength: 1000, description: 'Qué quieres saber de la pantalla. Por defecto, una descripción general.' }
        }
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 200_000,
      resumen: () => 'Mirar la pantalla y analizarla con IA',
      async run(args, ctx) {
        const png = await capturarPantalla()
        if (!png) return fallo('No se pudo capturar la pantalla.')
        return describir(png, textoOpcional(args['pregunta']) || 'Describe lo que hay en la pantalla: aplicación, contenido principal y cualquier mensaje o error visible.', ctx.signal)
      }
    },
    {
      name: 'leer_pantalla',
      description:
        'Lee todo el texto visible en la pantalla (OCR de Windows; si no está disponible, usa el modelo de visión). ' +
        'Úsala cuando el usuario pida leer, dictar, copiar o resumir el texto que tiene delante (un correo, un documento abierto, un mensaje de error).',
      parameters: { type: 'object', properties: {} },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 200_000,
      resumen: () => 'Leer el texto de la pantalla',
      async run(_args, ctx) {
        const png = await capturarPantalla()
        if (!png) return fallo('No se pudo capturar la pantalla.')
        let motivo = ''
        try {
          const r = await ocrDeBuffer(png, ctx.signal)
          if (!r.lineas.length) return ok('No se detectó texto en la pantalla.')
          let texto = r.lineas.join('\n')
          if (texto.length > MAX_TEXTO_OCR) texto = texto.slice(0, MAX_TEXTO_OCR) + '\n… [texto recortado]'
          return ok(`Texto en pantalla (OCR de Windows${r.idioma ? `, ${r.idioma}` : ''}):\n${texto}`, { lineas: r.lineas.length })
        } catch (e) {
          if (ctx.signal.aborted) return fallo('Lectura cancelada.')
          motivo = mensajeError(e)
        }
        const r = await describir(png, PREGUNTA_TRANSCRIBIR, ctx.signal)
        if (!r.ok) return fallo(`No se pudo leer la pantalla. OCR: ${motivo} Visión: ${r.content}`)
        return ok(`Texto en pantalla (transcrito con visión):\n${r.content}`)
      }
    },
    {
      name: 'ver_camara',
      description:
        'Toma una foto con la cámara web y la analiza con un modelo de visión. Úsala solo cuando el usuario pida expresamente ' +
        'que mires por la cámara (p. ej. "¿qué tengo en la mano?", "¿cómo me veo?", "lee este papel que te enseño"). La cámara se apaga justo después.',
      parameters: {
        type: 'object',
        properties: {
          pregunta: { type: 'string', maxLength: 1000, description: 'Qué quieres saber de la imagen de la cámara.' }
        }
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 200_000,
      resumen: () => 'Tomar una foto con la cámara y analizarla',
      async run(args, ctx) {
        if (settings.get().vision?.cameraEnabled === false) {
          return fallo('La cámara está desactivada en Zenpas. Actívala en Ajustes > Visión si quieres que pueda usarla.')
        }
        let png: Buffer
        try {
          png = await vision.capturarCamara()
        } catch (e) {
          return fallo(mensajeError(e))
        }
        if (!png.length) return fallo('No se pudo capturar la imagen de la cámara.')
        return describir(png, textoOpcional(args['pregunta']) || 'Describe lo que ves en la imagen de la cámara.', ctx.signal)
      }
    },
    {
      name: 'describir_imagen',
      description:
        'Analiza un archivo de imagen del equipo (PNG, JPG, WEBP o GIF, máximo 20 MB) con un modelo de visión. ' +
        'Acepta una ruta absoluta o un nombre relativo a Documentos, Escritorio, Descargas o Imágenes.',
      parameters: {
        type: 'object',
        properties: {
          ruta: { type: 'string', maxLength: 1000, description: 'Ruta o nombre del archivo de imagen.' },
          pregunta: { type: 'string', maxLength: 1000, description: 'Qué quieres saber de la imagen.' }
        },
        required: ['ruta']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 200_000,
      async run(args, ctx) {
        try {
          const ruta = await resolverRutaUsuario(String(args['ruta'] ?? ''), entorno.rutas)
          const info = await stat(ruta)
          if (info.size > MAX_BYTES_IMAGEN) return fallo(`La imagen pesa ${(info.size / 1024 / 1024).toFixed(1)} MB; el máximo es 20 MB.`)
          const buf = await readFile(ruta)
          if (!detectarMime(buf)) return fallo(`"${basename(ruta)}" no es una imagen PNG, JPG, WEBP o GIF válida.`)
          return describir(buf, textoOpcional(args['pregunta']) || 'Describe la imagen con detalle.', ctx.signal)
        } catch (e) {
          return fallo(mensajeError(e))
        }
      }
    },
    {
      name: 'leer_documento',
      description:
        'Lee el texto de un documento del equipo: PDF, Word (.docx), Excel (.xlsx) o texto (.txt, .md, .csv, .json, .log). Solo lee, nunca modifica. ' +
        'Acepta una ruta absoluta o un nombre relativo a Documentos, Escritorio o Descargas. Devuelve hasta unos 12.000 caracteres; ' +
        'si el documento es largo, pide páginas (PDF) u hojas (Excel) concretas con "paginas".',
      parameters: {
        type: 'object',
        properties: {
          ruta: { type: 'string', maxLength: 1000, description: 'Ruta o nombre del archivo.' },
          paginas: { type: 'string', maxLength: 100, description: 'Opcional. Páginas del PDF u hojas del Excel: "3", "1-5" o "2,4,7-9".' }
        },
        required: ['ruta']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 90_000,
      async run(args) {
        try {
          const r = await leerDocumento(String(args['ruta'] ?? ''), { rutas: entorno.rutas, paginas: args['paginas'] })
          return ok(r.texto, { ruta: r.ruta, recortado: r.recortado })
        } catch (e) {
          if (e instanceof ErrorDocumento) return fallo(e.message)
          return fallo(`No se pudo leer el documento: ${mensajeError(e)}`)
        }
      }
    }
  ]
}
