import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) } }))

import { crearHerramientasVision } from '../../../src/main/vision/herramientas'
import type { VisionService } from '../../../src/main/vision/servicio'
import type { Herramienta } from '../../../src/main/herramientas/tipos'
import { ajustesFalsos, carpetaTemporal, entornoFalso } from '../herramientas/ayudas'
import { PNG_MINIMO } from './ayudas'

const ctx = { signal: new AbortController().signal, conversationId: 'c1' }

function preparar(opciones: { camara?: boolean; ocr?: (r: string) => Promise<{ idioma: string; lineas: string[] }>; plataforma?: NodeJS.Platform } = {}) {
  const dir = carpetaTemporal('zenpas-vh-')
  const settings = ajustesFalsos(dir, { vision: { providerId: '', model: '', cameraEnabled: opciones.camara ?? true } })
  const entorno = entornoFalso(dir, { plataforma: opciones.plataforma ?? 'linux' })
  entorno.electron.capturarPantalla = async () => PNG_MINIMO
  const preguntas: string[] = []
  let camaras = 0
  const vision: VisionService = {
    describir: async (_png, pregunta) => {
      preguntas.push(pregunta)
      return `descripción: ${pregunta.slice(0, 20)}`
    },
    capturarCamara: async () => {
      camaras++
      return PNG_MINIMO
    },
    capturarPantalla: async () => PNG_MINIMO
  }
  const herramientas = crearHerramientasVision({ vision, entorno, settings, ocr: opciones.ocr })
  const h = (n: string): Herramienta => herramientas.find((x) => x.name === n)!
  return { herramientas, h, preguntas, entorno, camaras: () => camaras }
}

describe('herramientas de visión', () => {
  it('define las cinco herramientas con su nivel de riesgo', () => {
    const { herramientas } = preparar()
    expect(herramientas.map((x) => [x.name, x.risk, x.source])).toEqual([
      ['ver_pantalla', 'moderado', 'integrada'],
      ['leer_pantalla', 'moderado', 'integrada'],
      ['ver_camara', 'moderado', 'integrada'],
      ['describir_imagen', 'seguro', 'integrada'],
      ['leer_documento', 'seguro', 'integrada']
    ])
  })

  it('ver_pantalla captura y describe con la pregunta', async () => {
    const { h, preguntas } = preparar()
    const r = await h('ver_pantalla').run({ pregunta: '¿qué error sale?' }, ctx)
    expect(r.ok).toBe(true)
    expect(preguntas).toEqual(['¿qué error sale?'])
  })

  it('leer_pantalla usa el OCR y borra el PNG temporal', async () => {
    let ruta = ''
    const { h, preguntas } = preparar({
      ocr: async (r) => {
        ruta = r
        return { idioma: 'es-ES', lineas: ['Línea 1', 'Línea 2'] }
      }
    })
    const r = await h('leer_pantalla').run({}, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toContain('Línea 1\nLínea 2')
    expect(preguntas).toEqual([])
    const { existsSync } = await import('node:fs')
    expect(existsSync(ruta)).toBe(false)
  })

  it('leer_pantalla recurre a la visión si el OCR falla (no Windows)', async () => {
    const { h, preguntas } = preparar({ ocr: async () => Promise.reject(new Error('El OCR solo está disponible en Windows.')) })
    const r = await h('leer_pantalla').run({}, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toContain('transcrito con visión')
    expect(preguntas[0]).toMatch(/Transcribe todo el texto visible/)
  })

  it('ver_camara respeta el ajuste de cámara', async () => {
    const off = preparar({ camara: false })
    const r = await off.h('ver_camara').run({}, ctx)
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/Ajustes > Visión/)
    expect(off.camaras()).toBe(0)
    const on = preparar()
    expect((await on.h('ver_camara').run({ pregunta: '¿qué tengo?' }, ctx)).ok).toBe(true)
    expect(on.camaras()).toBe(1)
  })

  it('describir_imagen valida que sea una imagen real', async () => {
    const { h, entorno, preguntas } = preparar()
    mkdirSync(entorno.rutas.imagenes, { recursive: true })
    writeFileSync(join(entorno.rutas.imagenes, 'foto.png'), PNG_MINIMO)
    writeFileSync(join(entorno.rutas.imagenes, 'falsa.png'), 'no soy png')
    expect((await h('describir_imagen').run({ ruta: 'foto.png' }, ctx)).ok).toBe(true)
    expect(preguntas).toHaveLength(1)
    const mal = await h('describir_imagen').run({ ruta: 'falsa.png' }, ctx)
    expect(mal.ok).toBe(false)
    expect(mal.content).toMatch(/no es una imagen/)
    expect((await h('describir_imagen').run({ ruta: 'nada.png' }, ctx)).ok).toBe(false)
  })

  it('leer_documento devuelve el texto o un error claro', async () => {
    const { h, entorno } = preparar()
    mkdirSync(entorno.rutas.documentos, { recursive: true })
    writeFileSync(join(entorno.rutas.documentos, 'a.md'), '# Título\nTexto')
    const r = await h('leer_documento').run({ ruta: 'a.md' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toContain('# Título')
    const e = await h('leer_documento').run({ ruta: 'b.md' }, ctx)
    expect(e.ok).toBe(false)
    expect(e.content).toMatch(/No encuentro/)
  })
})
