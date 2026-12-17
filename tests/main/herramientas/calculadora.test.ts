import { describe, expect, it } from 'vitest'
import { calcular, ErrorCalculo, formatearNumero } from '../../../src/main/herramientas/calculadora'

describe('calculadora segura', () => {
  it.each([
    ['2+3*4', 14],
    ['(2+3)*4', 20],
    ['2^3^2', 512],
    ['-2^2', -4],
    ['10 % 3', 1],
    ['sqrt(16) + abs(-3)', 7],
    ['5!', 120],
    ['2pi', 2 * Math.PI],
    ['3(4+1)', 15],
    ['3,5 * 2', 7],
    ['6 x 7', 42],
    ['12 ÷ 4 × 3', 9],
    ['2**10', 1024],
    ['max(1, 9, 3)', 9],
    ['log(1000)', 3],
    ['round(2.345, 2)', 2.35],
    ['1e3 + 1', 1001]
  ])('%s = %d', (expr, esperado) => {
    expect(calcular(expr)).toBeCloseTo(esperado, 10)
  })

  it('rechaza código y símbolos no matemáticos (no usa eval)', () => {
    for (const malo of ['process.exit()', 'constructor', 'alert(1)', '1; 2', 'a=1', '`x`', 'require("fs")', '__proto__']) {
      expect(() => calcular(malo)).toThrow(ErrorCalculo)
    }
  })

  it('da errores claros', () => {
    expect(() => calcular('1/0')).toThrow('dividir entre cero')
    expect(() => calcular('(1+2')).toThrow('Se esperaba ")"')
    expect(() => calcular('')).toThrow('vacía')
    expect(() => calcular('1'.padEnd(600, '+1'))).toThrow('demasiado larga')
    expect(() => calcular('('.repeat(100) + '1' + ')'.repeat(100))).toThrow('anidada')
  })

  it('formatea en español', () => {
    expect(formatearNumero(0.1 + 0.2)).toBe('0,3')
    expect(formatearNumero(1234567.5)).toBe('1.234.567,5')
  })
})
