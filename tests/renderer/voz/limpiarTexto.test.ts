import { describe, expect, it } from 'vitest'
import { agruparTrozos, limpiarTexto, trocearOraciones } from '@renderer/voz/limpiarTexto'

describe('limpiarTexto', () => {
  it('quita markdown de énfasis, encabezados y viñetas', () => {
    const md = '## Resultado\n\n**Listo**, abrí _Spotify_.\n- Primero\n- Segundo\n> nota'
    expect(limpiarTexto(md)).toBe('Resultado. Listo, abrí Spotify. Primero. Segundo. nota.')
  })
  it('sustituye enlaces por su texto y URLs por el dominio', () => {
    expect(limpiarTexto('Mira [la documentación](https://docs.ejemplo.com/a?b=1).')).toBe('Mira la documentación.')
    expect(limpiarTexto('Visita https://www.github.com/zenpas/app, ahí está.')).toBe('Visita github.com, ahí está.')
  })
  it('elimina emojis, banderas, tonos de piel y ZWJ', () => {
    expect(limpiarTexto('Hecho ✅ 🚀 👍🏽 👨‍👩‍👧 🇨🇴 ¡listo!')).toBe('Hecho ¡listo!')
  })
  it('no lee bloques de código', () => {
    const t = limpiarTexto('Aquí tienes:\n```ts\nconst x = 1\n```\nEso es todo.')
    expect(t).toBe('Aquí tienes: Te dejo el código en pantalla. Eso es todo.')
    expect(limpiarTexto('Usa `npm install` ahora')).toBe('Usa npm install ahora.')
  })
  it('convierte tablas en enumeraciones', () => {
    const t = limpiarTexto('| Ciudad | Temp |\n|---|---|\n| Bogotá | 18° |')
    expect(t).toBe('Ciudad, Temp. Bogotá, 18°.')
  })
  it('quita etiquetas HTML y de razonamiento', () => {
    expect(limpiarTexto('<think>pensando...</think>Hola <b>mundo</b>')).toBe('Hola mundo.')
  })
  it('devuelve vacío si no queda nada legible', () => {
    expect(limpiarTexto('🎉🎉')).toBe('')
    expect(limpiarTexto('')).toBe('')
    expect(limpiarTexto('---')).toBe('')
  })
  it('conserva números decimales y signos', () => {
    expect(limpiarTexto('La temperatura es 3.5 grados, ¿vale?')).toBe('La temperatura es 3.5 grados, ¿vale?')
  })
})

describe('trocearOraciones', () => {
  it('divide por oraciones', () => {
    const t = 'Hola, soy Zenpas y estoy listo. ¿En qué te ayudo hoy? Puedo abrir aplicaciones y buscar cosas.'
    expect(trocearOraciones(t)).toEqual([
      'Hola, soy Zenpas y estoy listo.',
      // "¿En qué te ayudo hoy?" (< 25 caracteres) se une a la siguiente
      '¿En qué te ayudo hoy? Puedo abrir aplicaciones y buscar cosas.'
    ])
    expect(trocearOraciones(t, 220, 10)).toHaveLength(3)
  })
  it('une fragmentos muy cortos', () => {
    expect(trocearOraciones('Listo. Hecho. Abrí Spotify para ti como pediste.')).toEqual(['Listo. Hecho. Abrí Spotify para ti como pediste.'])
  })
  it('no corta números decimales', () => {
    expect(trocearOraciones('La versión 3.5 ya está instalada en tu equipo.')).toHaveLength(1)
  })
  it('respeta el máximo partiendo por comas o palabras', () => {
    const larga = Array.from({ length: 60 }, (_, i) => `palabra${i}`).join(' ') + '.'
    const trozos = trocearOraciones(larga, 100)
    expect(trozos.length).toBeGreaterThan(1)
    for (const t of trozos) expect(t.length).toBeLessThanOrEqual(100)
    expect(trozos.join(' ')).toBe(larga)
  })
  it('vacío → []', () => {
    expect(trocearOraciones('   ')).toEqual([])
  })
})

describe('agruparTrozos', () => {
  it('primer grupo corto y el resto más largo', () => {
    const oraciones = Array.from({ length: 10 }, (_, i) => `Esta es la oración número ${i} del texto.`)
    const g = agruparTrozos(oraciones, 80, 300)
    expect(g[0]!.length).toBeLessThanOrEqual(80)
    expect(g.slice(1).every((x) => x.length <= 300)).toBe(true)
    expect(g.join(' ')).toBe(oraciones.join(' '))
  })
})

describe('cuenta regresiva', () => {
  it('cada número va en su propio trozo para sincronizar la animación', async () => {
    const { trocearOraciones } = await import('../../../src/renderer/src/voz/limpiarTexto')
    expect(trocearOraciones('Secuencia de autodestrucción activada. Cinco. Cuatro. Tres. Dos. Uno. ¡Bum! ... Tranquilo, era broma. Sigo aquí.')).toEqual([
      'Secuencia de autodestrucción activada.',
      'Cinco.',
      'Cuatro.',
      'Tres.',
      'Dos.',
      'Uno.',
      '¡Bum! ... Tranquilo, era broma. Sigo aquí.'
    ])
  })
})
