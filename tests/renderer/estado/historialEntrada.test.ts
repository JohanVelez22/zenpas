import { describe, expect, it } from 'vitest'
import { HistorialEntrada } from '../../../src/renderer/src/estado/historialEntrada'

const almacen = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('historial de «Escribe a Zenpas»', () => {
  it('↑ trae lo último, ↓ vuelve a lo que se estaba escribiendo', () => {
    const h = new HistorialEntrada(almacen())
    h.anadir('autodestrúyete')
    h.anadir('qué hora es')
    expect(h.anterior('borrador')).toBe('qué hora es')
    expect(h.anterior('qué hora es')).toBe('autodestrúyete')
    expect(h.anterior('x')).toBeNull()
    expect(h.siguiente()).toBe('qué hora es')
    expect(h.siguiente()).toBe('borrador')
    expect(h.siguiente()).toBeNull()
  })
  it('no repite seguidos, se guarda entre sesiones y sin historial no hace nada', () => {
    const a = almacen()
    const h = new HistorialEntrada(a)
    expect(h.anterior('')).toBeNull()
    h.anadir('autodestrúyete')
    h.anadir('autodestrúyete ')
    const h2 = new HistorialEntrada(a)
    expect(h2.anterior('')).toBe('autodestrúyete')
    expect(h2.anterior('')).toBeNull()
  })
})
