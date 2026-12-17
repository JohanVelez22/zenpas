/** Revisión 0.3.6: fallos confirmados en la calculadora (cada prueba falla hasta corregirlo). */
import { describe, expect, it } from 'vitest'
import { calcular } from '../../src/main/herramientas/calculadora'

describe('revisión: calculadora', () => {
  it('porcentaje seguido de + o -: «80000 * 15% + 100» da 0 (se lee como resto)', () => {
    expect(calcular('80000 * 15% + 100')).toBe(12100)
    expect(calcular('50% - 10')).toBeCloseTo(-9.5)
  })
  it('regresión: coma decimal junto a una función («sqrt(16) + 3,5») ahora da error', () => {
    expect(calcular('sqrt(16) + 3,5')).toBe(7.5)
  })
  it('argumentos de 3 cifras sin espacios se fusionan como miles: max(100,200,300) = 100200300', () => {
    expect(calcular('max(100,200,300)')).toBe(300)
  })
})
