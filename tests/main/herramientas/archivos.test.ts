import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { herramientasArchivos, rutaPermitida } from '../../../src/main/herramientas/integradas/archivos'
import { ajustesFalsos, carpetaTemporal, entornoFalso, memoriaFalsa } from './ayudas'

function crear() {
  const dir = carpetaTemporal()
  const entorno = entornoFalso(dir)
  const hs = herramientasArchivos({ entorno, settings: ajustesFalsos(dir), memory: memoriaFalsa() } as never)
  const h = (n: string) => hs.find((x) => x.name === n)!
  const ctx = { signal: new AbortController().signal } as never
  return { dir, entorno, ctx, crearArchivo: (a: Record<string, unknown>) => h('crear_archivo').run(a, ctx), editar: (a: Record<string, unknown>) => h('editar_archivo').run(a, ctx), h }
}

describe('crear y editar archivos', () => {
  it('crea en Documentos, sin sobrescribir, y añade .txt si falta la extensión', async () => {
    const { entorno, crearArchivo } = crear()
    const r1 = await crearArchivo({ nombre: 'lista de compras', contenido: 'leche' })
    expect(r1.ok).toBe(true)
    const ruta1 = (r1.data as { ruta: string }).ruta
    expect(ruta1).toBe(join(entorno.rutas.documentos, 'lista de compras.txt'))
    const r2 = await crearArchivo({ nombre: 'lista de compras.txt', contenido: 'pan' })
    expect((r2.data as { ruta: string }).ruta).toBe(join(entorno.rutas.documentos, 'lista de compras (2).txt'))
    expect(readFileSync(ruta1, 'utf8')).toBe('leche')
  })

  it('crea en el escritorio y rechaza ejecutables', async () => {
    const { entorno, crearArchivo } = crear()
    const r = await crearArchivo({ nombre: 'informe.md', contenido: '# Hola', carpeta: 'escritorio' })
    expect((r.data as { ruta: string }).ruta).toBe(join(entorno.rutas.escritorio, 'informe.md'))
    expect((await crearArchivo({ nombre: 'virus.exe', contenido: 'x' })).ok).toBe(false)
    expect((await crearArchivo({ nombre: 'script.bat', contenido: 'x' })).ok).toBe(false)
  })

  it('edita: añadir, reemplazar texto (con copia .bak) y reescribir', async () => {
    const { entorno, editar } = crear()
    mkdirSync(entorno.rutas.documentos, { recursive: true })
    const ruta = join(entorno.rutas.documentos, 'notas.txt')
    writeFileSync(ruta, 'uno\ndos')
    expect((await editar({ ruta: 'notas.txt', modo: 'añadir', texto: 'tres' })).ok).toBe(true)
    expect(readFileSync(ruta, 'utf8')).toBe('uno\ndos\ntres')
    expect((await editar({ ruta, modo: 'reemplazar_texto', buscar: 'dos', texto: 'DOS' })).ok).toBe(true)
    expect(readFileSync(ruta, 'utf8')).toBe('uno\nDOS\ntres')
    expect(readFileSync(`${ruta}.bak`, 'utf8')).toBe('uno\ndos\ntres')
    expect((await editar({ ruta, modo: 'reemplazar_texto', buscar: 'nada', texto: 'x' })).ok).toBe(false)
    expect((await editar({ ruta, modo: 'reescribir', texto: 'nuevo' })).ok).toBe(true)
    expect(readFileSync(ruta, 'utf8')).toBe('nuevo')
  })

  it('no sale de la carpeta personal ni toca AppData', async () => {
    const { entorno, editar } = crear()
    expect(rutaPermitida(entorno, join(entorno.rutas.inicio, 'AppData', 'x.txt'))).toBe(false)
    expect(rutaPermitida(entorno, join(entorno.rutas.inicio, '..', 'otro.txt'))).toBe(false)
    expect((await editar({ ruta: '/etc/hosts.txt', modo: 'añadir', texto: 'x' })).ok).toBe(false)
    expect((await editar({ ruta: '../../fuera.txt', modo: 'añadir', texto: 'x' })).ok).toBe(false)
    expect(existsSync(join(entorno.rutas.inicio, '..', 'fuera.txt'))).toBe(false)
  })

  it('editar pide confirmación (riesgo moderado)', () => {
    const { h } = crear()
    expect(h('editar_archivo').risk).toBe('moderado')
    expect(h('crear_archivo').risk).toBe('seguro')
  })
})

describe('carpetas, renombrar y borrar', () => {
  it('crea una carpeta en documentos y no falla si ya existe', async () => {
    const { dir, h, ctx } = crear()
    const r = await h('crear_carpeta').run({ nombre: 'Facturas 2026' }, ctx)
    expect(r.ok).toBe(true)
    expect(existsSync(join(dir, 'Documentos', 'Facturas 2026'))).toBe(true)
    expect((await h('crear_carpeta').run({ nombre: 'Facturas 2026' }, ctx)).content).toMatch(/ya existía/)
  })

  it('renombra conservando la extensión y encuentra el archivo sin extensión ni tildes', async () => {
    const { dir, h, ctx } = crear()
    mkdirSync(join(dir, 'Escritorio'), { recursive: true })
    writeFileSync(join(dir, 'Escritorio', 'Informé final.docx'), 'x')
    const r = await h('renombrar_archivo').run({ ruta: 'informe final', carpeta: 'escritorio', nuevo_nombre: 'Informe 2026' }, ctx)
    expect(r.ok).toBe(true)
    expect(existsSync(join(dir, 'Escritorio', 'Informe 2026.docx'))).toBe(true)
    expect(h('renombrar_archivo').risk).toBe('moderado')
  })

  it('mueve a otra carpeta sin sobrescribir', async () => {
    const { dir, h, ctx } = crear()
    mkdirSync(join(dir, 'Descargas'), { recursive: true })
    mkdirSync(join(dir, 'Documentos'), { recursive: true })
    writeFileSync(join(dir, 'Descargas', 'nota.txt'), 'a')
    writeFileSync(join(dir, 'Documentos', 'nota.txt'), 'b')
    const r = await h('renombrar_archivo').run({ ruta: 'nota.txt', carpeta: 'descargas', mover_a: 'documentos' }, ctx)
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/Ya existe/)
    const r2 = await h('renombrar_archivo').run({ ruta: 'nota.txt', carpeta: 'descargas', mover_a: 'escritorio' }, ctx)
    expect(r2.ok).toBe(true)
    expect(readFileSync(join(dir, 'Escritorio', 'nota.txt'), 'utf8')).toBe('a')
  })

  it('no convierte un documento en ejecutable ni toca las carpetas principales', async () => {
    const { dir, h, ctx } = crear()
    mkdirSync(join(dir, 'Documentos'), { recursive: true })
    writeFileSync(join(dir, 'Documentos', 'a.txt'), 'x')
    expect((await h('renombrar_archivo').run({ ruta: 'a.txt', nuevo_nombre: 'a.exe' }, ctx)).ok).toBe(false)
    expect((await h('renombrar_archivo').run({ ruta: join(dir, 'Documentos'), nuevo_nombre: 'Otra' }, ctx)).ok).toBe(false)
    expect((await h('eliminar_archivo').run({ ruta: join(dir, 'Documentos') }, ctx)).ok).toBe(false)
  })

  it('borrar manda a la papelera, siempre con confirmación', async () => {
    const { dir, h, ctx, entorno } = crear()
    mkdirSync(join(dir, 'Documentos'), { recursive: true })
    writeFileSync(join(dir, 'Documentos', 'borrador.txt'), 'x')
    expect(h('eliminar_archivo').risk).toBe('peligroso')
    const r = await h('eliminar_archivo').run({ ruta: 'borrador' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toMatch(/papelera/)
    expect(entorno.papelera).toEqual([join(dir, 'Documentos', 'borrador.txt')])
    expect(existsSync(join(dir, 'Documentos', 'borrador.txt'))).toBe(false)
  })

  it('si hay varios parecidos, pregunta cuál', async () => {
    const { dir, h, ctx } = crear()
    mkdirSync(join(dir, 'Documentos'), { recursive: true })
    writeFileSync(join(dir, 'Documentos', 'foto 1.txt'), 'x')
    writeFileSync(join(dir, 'Documentos', 'foto 2.txt'), 'x')
    const r = await h('eliminar_archivo').run({ ruta: 'foto' }, ctx)
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/varios parecidos/)
  })
})
