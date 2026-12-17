import { describe, expect, it } from 'vitest'
import { ssmlAzure, tonoDeFrase } from '../../../src/main/voz/nube'

describe('voz expresiva de Azure', () => {
  it('detecta el tono de cada frase', () => {
    expect(tonoDeFrase('¡Hola, Pascal!')).toBe('alegre')
    expect(tonoDeFrase('¡Listo, ya está abierta!')).toBe('entusiasta')
    expect(tonoDeFrase('Lo siento, no pude abrir la calculadora.')).toBe('empatico')
    expect(tonoDeFrase('¿Quieres que la abra?')).toBe('curioso')
    expect(tonoDeFrase('Son las cinco de la tarde.')).toBe('neutro')
  })

  it('aplica estilos solo a voces que los admiten', () => {
    const jorge = ssmlAzure('¡Hola, Pascal! Lo siento, no pude hacerlo.', 'es-MX-JorgeNeural', 1)
    expect(jorge).toContain("xmlns:mstts='https://www.w3.org/2001/mstts'")
    expect(jorge).toContain("style='cheerful'")
    expect(jorge).toContain("style='sad'")
    const salome = ssmlAzure('¡Hola!', 'es-CO-SalomeNeural', 1)
    expect(salome).not.toContain('express-as')
    expect(ssmlAzure('Hola', 'es-MX-Ximena:DragonHDLatestNeural', 1)).toContain("name='es-MX-Ximena:DragonHDLatestNeural'")
  })

  it('escapa el texto', () => {
    expect(ssmlAzure('A & B <c>', 'es-CO-SalomeNeural', 1)).toContain('A &amp; B &lt;c&gt;')
  })
})
