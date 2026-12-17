import { describe, expect, it } from 'vitest'
import { formatearTelefono, normalizarTelefono, pareceTelefono, intentarNormalizarTelefono, limpiarCodigoPais } from '../../../src/main/mensajeria/telefono'

describe('normalizarTelefono (E.164)', () => {
  it('completa móviles colombianos con +57 por defecto', () => {
    expect(normalizarTelefono('3001234567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('300 123 4567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('(300) 123-45-67', '57')).toBe('+573001234567')
    expect(normalizarTelefono('300.123.4567', '+57')).toBe('+573001234567')
  })

  it('acepta fijos colombianos de 10 dígitos (60x)', () => {
    expect(normalizarTelefono('601 234 5678', '57')).toBe('+576012345678')
  })

  it('respeta prefijos internacionales con + y con 00', () => {
    expect(normalizarTelefono('+57 300 123 4567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('0057 300 123 4567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('+34 612 34 56 78', '57')).toBe('+34612345678')
    expect(normalizarTelefono('0034612345678', '57')).toBe('+34612345678')
    expect(normalizarTelefono('+1 (305) 555-1234')).toBe('+13055551234')
  })

  it('reconoce el código de país escrito sin +', () => {
    expect(normalizarTelefono('573001234567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('57 300 123 4567', '57')).toBe('+573001234567')
  })

  it('quita el 0 troncal nacional', () => {
    expect(normalizarTelefono('0 300 123 4567', '57')).toBe('+573001234567')
    expect(normalizarTelefono('011 1234 5678', '54')).toBe('+541112345678')
  })

  it('usa otros países por defecto', () => {
    expect(normalizarTelefono('55 1234 5678', '52')).toBe('+525512345678')
    expect(normalizarTelefono('612 345 678', '34')).toBe('+34612345678')
  })

  it('rechaza entradas no válidas con mensajes en español', () => {
    expect(() => normalizarTelefono('', '57')).toThrow(/vacío/)
    expect(() => normalizarTelefono('300abc4567', '57')).toThrow(/no es un teléfono válido/)
    expect(() => normalizarTelefono('12345', '57')).toThrow(/\+57/)
    expect(() => normalizarTelefono('30012345678', '57')).toThrow(/10 dígitos/)
    expect(() => normalizarTelefono('3001234567', '')).toThrow(/prefijo de país/)
    expect(() => normalizarTelefono('+57 300+1234567', '57')).toThrow(/\+/)
    expect(() => normalizarTelefono('+1234567890123456', '57')).toThrow(/entre 8 y 15/)
    expect(() => normalizarTelefono('300 123 4567; rm -rf /', '57')).toThrow()
    expect(intentarNormalizarTelefono('hola', '57')).toBeNull()
  })

  it('limpia el código de país del ajuste', () => {
    expect(limpiarCodigoPais('+57')).toBe('57')
    expect(limpiarCodigoPais('0')).toBe('')
    expect(limpiarCodigoPais('abcd')).toBe('')
  })

  it('distingue teléfonos de nombres', () => {
    expect(pareceTelefono('+57 300 123 4567')).toBe(true)
    expect(pareceTelefono('3001234567')).toBe(true)
    expect(pareceTelefono('mamá')).toBe(false)
    expect(pareceTelefono('123')).toBe(false)
  })

  it('formatea para mostrar', () => {
    expect(formatearTelefono('+573001234567')).toBe('+57 300 123 4567')
    expect(formatearTelefono('+34612345678')).toBe('+34 612 345 678')
    expect(formatearTelefono('+50688887777')).toBe('+506 8888 7777')
    expect(formatearTelefono('+99912345678')).toBe('+99912345678')
  })
})
