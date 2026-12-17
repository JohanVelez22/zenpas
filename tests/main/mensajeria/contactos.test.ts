import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createContactStore, normalizarUsuarioTelegram, puntuarNombre } from '../../../src/main/mensajeria/contactos'
import { carpetaTemporal } from '../herramientas/ayudas'

function agenda() {
  const dir = carpetaTemporal('zenpas-contactos-')
  const store = createContactStore(dir)
  const mama = store.save({ name: 'María López', aliases: ['mamá', 'mi madre'], phone: '300 123 4567' }, '57')
  const jefe = store.save({ name: 'Carlos Ruiz', aliases: ['mi jefe'], phone: '+57 310 555 0000', telegramUser: '@carlosruiz' }, '57')
  const juanP = store.save({ name: 'Juan Pérez', aliases: [], phone: '3157778888' }, '57')
  const juanG = store.save({ name: 'Juan Gómez', aliases: [], phone: '3159990000' }, '57')
  return { dir, store, mama, jefe, juanP, juanG }
}

describe('almacén de contactos', () => {
  it('crea id, normaliza teléfono y Telegram y persiste en contactos.json', () => {
    const { dir, store, mama, jefe } = agenda()
    expect(mama.id).toMatch(/[0-9a-f-]{36}/)
    expect(mama.phone).toBe('+573001234567')
    expect(jefe.telegramUser).toBe('carlosruiz')
    expect(existsSync(join(dir, 'contactos.json'))).toBe(true)
    const otro = createContactStore(dir)
    expect(otro.list().map((c) => c.name)).toEqual(['Carlos Ruiz', 'Juan Gómez', 'Juan Pérez', 'María López'])
    expect(otro.get(mama.id)?.aliases).toEqual(['mamá', 'mi madre'])
    expect(store.list()).toHaveLength(4)
  })

  it('actualiza por id y borra', () => {
    const { dir, store, mama } = agenda()
    store.save({ ...mama, phone: '3001111111' }, '57')
    expect(store.get(mama.id)?.phone).toBe('+573001111111')
    expect(store.list()).toHaveLength(4)
    store.remove(mama.id)
    expect(createContactStore(dir).get(mama.id)).toBeNull()
  })

  it('rechaza datos no válidos sin corromper el archivo', () => {
    const { dir, store } = agenda()
    expect(() => store.save({ name: '  ', aliases: [] }, '57')).toThrow(/nombre/)
    expect(() => store.save({ name: 'X', aliases: [], phone: '12' }, '57')).toThrow()
    expect(() => store.save({ name: 'X', aliases: [], telegramUser: 'a b' }, '57')).toThrow(/Telegram/)
    expect(() => store.save({ name: 'X', aliases: [], preferredApp: 'signal' as never }, '57')).toThrow(/whatsapp o telegram/)
    expect(createContactStore(dir).list()).toHaveLength(4)
  })

  it('deduplica alias y quita los que repiten el nombre', () => {
    const { store } = agenda()
    const c = store.save({ name: 'Ana', aliases: ['ana', 'Anita', 'anita', ' ', 'ANITA'] }, '57')
    expect(c.aliases).toEqual(['Anita'])
  })

  it('tolera un archivo corrupto o con entradas inválidas', () => {
    const dir = carpetaTemporal('zenpas-contactos-')
    writeFileSync(join(dir, 'contactos.json'), JSON.stringify({ contactos: [{ id: 'a', name: 'Ok', aliases: [], phone: '+573001234567' }, { name: '' }, 42] }))
    expect(createContactStore(dir).list().map((c) => c.name)).toEqual(['Ok'])
    const dir2 = carpetaTemporal('zenpas-contactos-')
    writeFileSync(join(dir2, 'contactos.json'), '{no es json')
    expect(createContactStore(dir2).list()).toEqual([])
  })

  it('el archivo guardado es JSON válido', () => {
    const { dir } = agenda()
    const datos = JSON.parse(readFileSync(join(dir, 'contactos.json'), 'utf8'))
    expect(datos.contactos).toHaveLength(4)
  })
})

describe('búsqueda difusa', () => {
  it('ignora acentos y mayúsculas: mama = Mamá', () => {
    const { store, mama } = agenda()
    expect(store.buscar('mama').mejor?.id).toBe(mama.id)
    expect(store.buscar('MAMÁ').mejor?.id).toBe(mama.id)
    expect(store.buscar('mami').mejor?.id).toBe(mama.id)
    expect(store.buscar('a mi mamá').mejor?.id).toBe(mama.id)
  })

  it('entiende alias con posesivo: "mi jefe" y "jefe"', () => {
    const { store, jefe } = agenda()
    expect(store.buscar('mi jefe').mejor?.id).toBe(jefe.id)
    expect(store.buscar('jefe').mejor?.id).toBe(jefe.id)
    expect(store.buscar('@carlosruiz').mejor?.id).toBe(jefe.id)
  })

  it('tolera errores de transcripción', () => {
    const { store, jefe } = agenda()
    expect(store.buscar('Carlo Ruis').mejor?.id).toBe(jefe.id)
  })

  it('marca como ambiguo "Juan" con dos Juanes y da alternativas', () => {
    const { store, juanP, juanG } = agenda()
    const r = store.buscar('juan')
    expect(r.ambiguo).toBe(true)
    expect([r.mejor?.id, ...r.alternativas.map((c) => c.id)]).toEqual(expect.arrayContaining([juanP.id, juanG.id]))
    const exacto = store.buscar('Juan Pérez')
    expect(exacto.ambiguo).toBe(false)
    expect(exacto.mejor?.id).toBe(juanP.id)
  })

  it('no inventa coincidencias', () => {
    const { store } = agenda()
    const r = store.buscar('Roberto')
    expect(r.mejor).toBeNull()
    expect(store.buscar('').mejor).toBeNull()
  })

  it('busca por teléfono en cualquier formato', () => {
    const { store, mama } = agenda()
    expect(store.buscar('+57 300 123 4567', '57').mejor?.id).toBe(mama.id)
    expect(store.buscar('3001234567', '57').mejor?.id).toBe(mama.id)
  })

  it('puntúa por niveles', () => {
    expect(puntuarNombre('María López', 'maria lopez')).toBe(100)
    expect(puntuarNombre('lopez maria', 'María López')).toBe(96)
    expect(puntuarNombre('maria', 'María López')).toBeGreaterThanOrEqual(80)
    expect(puntuarNombre('xyz', 'María López')).toBe(0)
  })

  it('normaliza usuarios de Telegram', () => {
    expect(normalizarUsuarioTelegram('@Pepe_123')).toBe('Pepe_123')
    expect(normalizarUsuarioTelegram('https://t.me/pepe_123')).toBe('pepe_123')
    expect(() => normalizarUsuarioTelegram("pepe'; calc")).toThrow()
    expect(() => normalizarUsuarioTelegram('1abc')).toThrow()
  })
})
