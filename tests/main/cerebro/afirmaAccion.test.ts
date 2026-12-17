import { describe, expect, it, vi } from 'vitest'
import { afirmaAccion } from '../../../src/main/cerebro/orquestador'

vi.mock('electron', () => ({}))

describe('afirmaAccion', () => {
  it('detecta cuando el modelo dice que lo hizo sin hacerlo', () => {
    expect(afirmaAccion('¡Claro! Ahora abro Word y escribo eso para ti. Queda listo.')).toBe(true)
    expect(afirmaAccion('Abriendo Word...')).toBe(true)
    expect(afirmaAccion('Perfecto, voy a abrir Word y escribirlo.')).toBe(true)
    expect(afirmaAccion('Listo, ya está guardado en Documentos.')).toBe(true)
  })
  it('no salta con respuestas normales', () => {
    expect(afirmaAccion('Tokio es la capital de Japón.')).toBe(false)
    expect(afirmaAccion('Good morning.')).toBe(false)
    expect(afirmaAccion('No encontré ese archivo. ¿Me dices el nombre exacto?')).toBe(false)
  })
})

describe('afirmaAccion en pretérito', () => {
  it('«Hace un momento he escrito…» cuenta como afirmar que lo hizo', () => {
    expect(afirmaAccion('Hace un momento he escrito "reunión el lunes a las 9" en el Bloc de notas.')).toBe(true)
  })
})
