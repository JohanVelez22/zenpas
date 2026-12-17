import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@shared/types'
import { createConversationStore, createMemoryStore, normalizar, puntuarBm25, tokenizar } from '../../../src/main/memoria'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'zenpas-mem-'))
const msg = (role: ChatMessage['role'], content: string, i = 0): ChatMessage => ({ id: `m${i}-${Math.random()}`, role, content, createdAt: Date.now() + i })

describe('texto', () => {
  it('normaliza acentos, mayúsculas y signos', () => {
    expect(normalizar('¡Canción ÁRBOL, pingüino!')).toBe('cancion arbol pinguino')
  })
  it('quita stopwords y reduce plurales', () => {
    expect(tokenizar('Los gatos de mi casa')).toEqual(['gato', 'casa'])
    expect(tokenizar('gato')).toEqual(tokenizar('gatos'))
  })
  it('BM25 favorece términos raros', () => {
    const s = puntuarBm25(['raro'], [['comun', 'raro'], ['comun'], ['comun', 'comun']])
    expect(s[0]).toBeGreaterThan(0)
    expect(s[1]).toBe(0)
  })
})

describe('memoria', () => {
  it('relevant() encuentra recuerdos aunque cambien los acentos y aumenta hits', () => {
    const dir = tmp()
    const m = createMemoryStore(dir)
    const cafe = m.add('Al usuario le gusta el café sin azúcar', ['preferencias'])
    m.add('Su hija se llama Lucía y tiene 7 años')
    m.add('Trabaja como diseñador gráfico en Medellín')
    const r = m.relevant('cafe azucar')
    expect(r[0]?.id).toBe(cafe.id)
    expect(r).toHaveLength(1)
    expect(m.relevant('¿Cómo se llama mi HIJA?')[0]?.text).toContain('Lucía')
    expect(m.relevant('medellin')[0]?.text).toContain('Medellín')
    expect(m.list().find((i) => i.id === cafe.id)?.hits).toBe(1)
    expect(m.relevant('')).toEqual([])
    expect(m.relevant('el de la')).toEqual([])
  })

  it('la recencia desempata a favor de lo nuevo', () => {
    let t = Date.now() - 200 * 86_400_000
    const m = createMemoryStore(tmp(), { ahora: () => t })
    const viejo = m.add('Le gusta el fútbol del Real Madrid')
    t = Date.now()
    const nuevo = m.add('Le gusta el fútbol del Atlético Nacional')
    expect(m.relevant('futbol', 2).map((i) => i.id)).toEqual([nuevo.id, viejo.id])
  })

  it('persiste, evita duplicados y se recarga', () => {
    const dir = tmp()
    const m = createMemoryStore(dir)
    m.add('Vive en Bogotá')
    m.add('vive en bogota')
    const b = m.add('Tiene un perro llamado Toby')
    m.remove(b.id)
    m.flush()
    const m2 = createMemoryStore(dir)
    expect(m2.list().map((i) => i.text)).toEqual(['Vive en Bogotá'])
    expect(() => m2.add('   ')).toThrow()
    m2.clear()
    m2.flush()
    expect(createMemoryStore(dir).list()).toEqual([])
  })

  it('tolera un archivo corrupto', () => {
    const dir = tmp()
    writeFileSync(join(dir, 'memoria.json'), '{roto')
    expect(createMemoryStore(dir).list()).toEqual([])
  })
})

describe('conversaciones', () => {
  it('se persisten y recargan con título automático', () => {
    const dir = tmp()
    const c = createConversationStore(dir)
    const id = c.create()
    c.append(id, msg('user', '¿Qué tiempo hace hoy en Madrid?', 1))
    c.append(id, msg('assistant', 'Soleado, 24 °C.', 2))
    const otro = c.create('Fijado')
    c.append(otro, msg('user', 'hola', 3))
    c.flush()

    const c2 = createConversationStore(dir)
    const lista = c2.list()
    expect(lista).toHaveLength(2)
    const conv = c2.get(id)!
    expect(conv.title).toBe('¿Qué tiempo hace hoy en Madrid?')
    expect(conv.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(c2.get(otro)!.title).toBe('Fijado')
    expect(existsSync(join(dir, 'conversaciones', `${id}.json`))).toBe(true)
  })

  it('borra conversaciones y su archivo', () => {
    const dir = tmp()
    const c = createConversationStore(dir)
    const id = c.create()
    c.append(id, msg('user', 'x'))
    c.flush()
    c.remove(id)
    c.flush()
    expect(c.get(id)).toBeNull()
    expect(existsSync(join(dir, 'conversaciones', `${id}.json`))).toBe(false)
    expect(createConversationStore(dir).list()).toEqual([])
  })

  it('rechaza ids con rutas (sin path traversal) y crea las que no existen', () => {
    const dir = tmp()
    const c = createConversationStore(dir)
    expect(() => c.append('../../malo', msg('user', 'x'))).toThrow()
    expect(c.get('../ajustes')).toBeNull()
    c.append('id-nuevo', msg('user', 'hola'))
    expect(c.get('id-nuevo')?.messages).toHaveLength(1)
  })

  it('reconstruye el índice si falta', () => {
    const dir = tmp()
    const c = createConversationStore(dir)
    const id = c.create('Recuperable')
    c.append(id, msg('user', 'x'))
    c.flush()
    writeFileSync(join(dir, 'conversaciones', 'indice.json'), 'basura')
    const c2 = createConversationStore(dir)
    expect(c2.list().map((x) => x.id)).toEqual([id])
    expect(c2.get(id)?.title).toBe('Recuperable')
    c2.flush()
    expect(JSON.parse(readFileSync(join(dir, 'conversaciones', 'indice.json'), 'utf8')).items).toHaveLength(1)
  })
})
