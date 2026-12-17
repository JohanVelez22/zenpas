/** Revisión 0.3.6: variante débil «en paz» de la palabra de activación. */
import { describe, expect, it } from 'vitest'
import { decidirFrase } from '../../src/renderer/src/voz/palabraClave'

const reposo = (t: string) => decidirFrase(t, { contexto: 'reposo', palabras: ['Zenpas'], palabraActivacion: true })

describe('revisión: «en paz» al principio', () => {
  it('órdenes reales tras una coma se pierden porque la siguiente palabra está en CONTINUAN_EN_PAZ', () => {
    expect(reposo('En paz, ¿qué hora es?')).toEqual({ accion: 'comando', texto: '¿Qué hora es?' })
    expect(reposo('En paz, la hora')).toEqual({ accion: 'comando', texto: 'La hora' })
    expect(reposo('En paz, el clima')).toEqual({ accion: 'comando', texto: 'El clima' })
  })
  it('frases corrientes que empiezan por «en paz» se envían al cerebro', () => {
    expect(reposo('En paz te dejo')).toEqual({ accion: 'ignorar' })
    expect(reposo('En paz me dejas')).toEqual({ accion: 'ignorar' })
  })
})
