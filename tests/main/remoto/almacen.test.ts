import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crearAlmacen, crearGestorEmparejamiento, DURACION_EMPAREJAMIENTO_MS, hashToken } from '../../../src/main/remoto/almacen'

describe('emparejamiento de un solo uso', () => {
  it('genera código de 6 dígitos y token largo', () => {
    const g = crearGestorEmparejamiento()
    const p = g.nuevo()
    expect(p.codigo).toMatch(/^\d{6}$/)
    expect(p.token.length).toBeGreaterThanOrEqual(32)
  })

  it('el token caduca a los 5 minutos', () => {
    let t = 1000
    const g = crearGestorEmparejamiento(() => t)
    const p = g.nuevo()
    t += DURACION_EMPAREJAMIENTO_MS - 1
    expect(g.actual()).not.toBeNull()
    t += 1
    expect(g.canjearToken(p.token)).toEqual({ ok: false, motivo: 'caducado' })
  })

  it('token y código sirven una sola vez (y uno consume al otro)', () => {
    const g = crearGestorEmparejamiento()
    const p = g.nuevo()
    expect(g.canjearToken(p.token)).toEqual({ ok: true })
    expect(g.canjearToken(p.token).ok).toBe(false)
    expect(g.canjearCodigo(p.codigo).ok).toBe(false)
    const q = g.nuevo()
    expect(g.canjearCodigo(` ${q.codigo} `)).toEqual({ ok: true })
    expect(g.canjearToken(q.token).ok).toBe(false)
  })

  it('un emparejamiento nuevo invalida el anterior', () => {
    const g = crearGestorEmparejamiento()
    const p = g.nuevo()
    g.nuevo()
    expect(g.canjearToken(p.token).ok).toBe(false)
  })

  it('tras 5 códigos erróneos se anula', () => {
    const g = crearGestorEmparejamiento()
    const p = g.nuevo()
    const malo = p.codigo === '000000' ? '111111' : '000000'
    for (let i = 0; i < 4; i++) expect(g.canjearCodigo(malo)).toEqual({ ok: false, motivo: 'incorrecto' })
    expect(g.canjearCodigo(malo)).toEqual({ ok: false, motivo: 'bloqueado' })
    expect(g.canjearCodigo(p.codigo).ok).toBe(false)
  })
})

describe('almacén de dispositivos', () => {
  it('guarda solo el hash del token y autentica por hash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zenpas-alm-'))
    const a = crearAlmacen(dir)
    const { dispositivo, token } = a.agregarDispositivo('iPhone · Safari')
    const archivo = readFileSync(join(dir, 'remoto.json'), 'utf8')
    expect(archivo).not.toContain(token)
    expect(archivo).toContain(hashToken(token))
    expect(Buffer.from(token, 'base64url').length).toBe(32)
    expect(a.autenticar(token)?.id).toBe(dispositivo.id)
    expect(a.autenticar(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'))).toBeNull()
    expect(a.autenticar(hashToken(token))).toBeNull() // el hash no sirve como token
    // se recarga del disco
    const b = crearAlmacen(dir)
    expect(b.autenticar(token)?.name).toBe('iPhone · Safari')
    expect(b.quitar(dispositivo.id)).toBe(true)
    expect(crearAlmacen(dir).autenticar(token)).toBeNull()
  })

  it('persiste el offset de Telegram y los chats', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zenpas-alm-'))
    const a = crearAlmacen(dir)
    a.setOffset(42)
    a.setChat('7', 'conv-1')
    const b = crearAlmacen(dir)
    expect(b.datos().telegramOffset).toBe(42)
    expect(b.datos().telegramChats['7']).toBe('conv-1')
  })
})
