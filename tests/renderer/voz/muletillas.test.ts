import { describe, expect, it } from 'vitest'
import { VariadorMuletillas } from '../../../src/renderer/src/voz/muletillas'

describe('VariadorMuletillas', () => {
  it('deja la primera muletilla y quita la repetida', () => {
    const v = new VariadorMuletillas()
    expect(v.variar('Claro. Son las cinco.')).toBe('Claro. Son las cinco.')
    expect(v.variar('¡Claro! abro Spotify.')).toBe('Abro Spotify.')
    expect(v.variar('Perfecto, ya está.')).toBe('Perfecto, ya está.')
  })
  it('quita muletillas apiladas y cierres repetidos', () => {
    const v = new VariadorMuletillas()
    expect(v.variar('¡Claro! ¡Perfecto! Hecho el cambio.')).toBe('¡Claro! Hecho el cambio.')
    expect(v.variar('Puse la canción. ¿Algo más?')).toBe('Puse la canción. ¿Algo más?')
    expect(v.variar('Subí el volumen. ¿Algo más?')).toBe('Subí el volumen.')
  })
  it('no deja vacía una respuesta que solo es la muletilla ni toca frases normales', () => {
    const v = new VariadorMuletillas()
    expect(v.variar('Listo.')).toBe('Listo.')
    expect(v.variar('Listo.')).toBe('Listo.')
    expect(v.variar('Claramente hoy hace sol.')).toBe('Claramente hoy hace sol.')
    expect(v.variar('Bogotá está nublada.')).toBe('Bogotá está nublada.')
  })
  it('en flujo solo mira la apertura del primer trozo', () => {
    const v = new VariadorMuletillas()
    v.variar('Claro. Uno.')
    expect(v.variar('Claro. Dos.', false)).toBe('Claro. Dos.')
  })
})
