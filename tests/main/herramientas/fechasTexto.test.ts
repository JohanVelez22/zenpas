import { describe, expect, it } from 'vitest'
import { corregirFechas } from '../../../src/main/herramientas/integradas/fechasTexto'

const hoy = new Date(2026, 11, 9, 23, 0) // miércoles 9 de diciembre de 2026

describe('fechas en lo que se dicta', () => {
  it('manda el día de la semana (caso real: «Lunes 16 de diciembre» cuando el lunes es el 14)', () => {
    expect(corregirFechas('Reunión el Lunes 16 de diciembre a las 9', hoy)).toBe('Reunión el Lunes 14 de diciembre a las 9')
    expect(corregirFechas('el viernes 16', hoy)).toBe('el viernes 11')
    expect(corregirFechas('el sábado, 20', hoy)).toBe('el sábado, 12')
  })
  it('no toca fechas que ya están bien', () => {
    for (const t of ['el lunes 14', 'viernes 11 de diciembre', 'lunes 2 de marzo', 'domingo 3 de enero', 'el lunes 21'])
      expect(corregirFechas(t, hoy)).toBe(t)
  })
})
