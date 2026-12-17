import { describe, expect, it } from 'vitest'
import { aprenderDe, extraerDatos } from '../../../src/main/cerebro/aprendizaje'
import type { MemoryItem } from '@shared/types'

const textos = (m: string): string[] => extraerDatos(m).map((d) => d.texto)

function memoriaFalsa(): { list: () => MemoryItem[]; add: (t: string, tags?: string[]) => MemoryItem; remove: (id: string) => void; items: MemoryItem[] } {
  const items: MemoryItem[] = []
  let n = 0
  return {
    items,
    list: () => [...items],
    add(text, tags = []) {
      const it = { id: String(++n), text, tags, createdAt: Date.now(), hits: 0 }
      items.push(it)
      return it
    },
    remove(id) {
      const i = items.findIndex((x) => x.id === id)
      if (i >= 0) items.splice(i, 1)
    }
  }
}

describe('extraerDatos', () => {
  it('aprende nombre, ciudad, trabajo y parentescos', () => {
    expect(textos('Hola Zenpas, me llamo johan velez')).toEqual(['El usuario se llama Johan Velez.'])
    expect(textos('me llamo Johan y vivo en Bogotá')).toEqual(['El usuario se llama Johan.', 'El usuario vive en Bogotá.'])
    expect(textos('me llamo Johan y trabajo como diseñador')).toEqual(['El usuario se llama Johan.', 'El usuario trabaja como diseñador.'])
    expect(textos('vivo en Bogotá y quiero saber el clima')).toEqual(['El usuario vive en Bogotá.'])
    expect(textos('trabajo como desarrollador de software')).toEqual(['El usuario trabaja como desarrollador de software.'])
    expect(textos('mi hermana se llama Laura')).toEqual(['La hermana del usuario se llama Laura.'])
    expect(textos('mi perro se llama Toby')).toEqual(['La mascota (perro) del usuario se llama Toby.'])
    expect(textos('mi cumpleaños es el 22 de marzo')).toEqual(['El cumpleaños del usuario es el 22 de marzo.'])
    expect(textos('mi color favorito es el azul')).toEqual(['Su color favorito es el azul.'])
  })
  it('acumula gustos y preferencias', () => {
    expect(textos('me gusta el rock en español')).toEqual(['Al usuario le gusta el rock en español.'])
    expect(textos('no me gusta el café')).toEqual(['Al usuario no le gusta el café.'])
    expect(textos('me encantan los videojuegos')).toEqual(['Al usuario le encantan los videojuegos.'])
    expect(textos('prefiero respuestas cortas')).toEqual(['El usuario prefiere respuestas cortas.'])
  })
  it('ignora preguntas, hipótesis, órdenes y frases largas', () => {
    for (const m of [
      '¿cómo me llamo?',
      'si me llamara Pedro sería raro',
      'recuerda que me gusta el té',
      'pon música que me guste',
      'qué hora es',
      'me gusta que cuando hablas lo hagas más despacio y con calma y sin repetir nada de lo anterior',
      'abre el bloc de notas',
      'dime una adivinanza',
      'dime la hora',
      'dime algo bonito'
    ])
      expect(textos(m), m).toEqual([])
  })
})

describe('aprenderDe', () => {
  it('reemplaza los datos únicos y no duplica', () => {
    const mem = memoriaFalsa()
    expect(aprenderDe('vivo en Medellín', mem)).toEqual(['El usuario vive en Medellín.'])
    expect(aprenderDe('vivo en Medellín', mem)).toEqual([])
    expect(aprenderDe('ahora vivo en Cali', mem)).toEqual(['El usuario vive en Cali.'])
    expect(mem.items.map((i) => i.text)).toEqual(['El usuario vive en Cali.'])
    expect(mem.items[0]!.tags).toEqual(['aprendido'])
  })
  it('los gustos se acumulan', () => {
    const mem = memoriaFalsa()
    aprenderDe('me gusta el fútbol', mem)
    aprenderDe('me gusta la salsa', mem)
    expect(mem.items).toHaveLength(2)
  })
  it('nunca lanza aunque la memoria falle', () => {
    const rota = { list: () => { throw new Error('x') }, add: () => { throw new Error('x') }, remove: () => undefined }
    expect(aprenderDe('me llamo Ana', rota as never)).toEqual([])
  })
})

describe('esSoloDeclaracion', () => {
  it('un dato personal sin petición no lleva herramientas', async () => {
    const { esSoloDeclaracion } = await import('../../../src/main/cerebro/aprendizaje')
    expect(esSoloDeclaracion('me gusta el rock')).toBe(true)
    expect(esSoloDeclaracion('me llamo Johan y vivo en Bogotá')).toBe(true)
    expect(esSoloDeclaracion('me gusta el rock, ponme algo')).toBe(false)
    expect(esSoloDeclaracion('pon música que me guste')).toBe(false)
    expect(esSoloDeclaracion('¿me gusta el rock?')).toBe(false)
    expect(esSoloDeclaracion('abre Spotify')).toBe(false)
  })
})
