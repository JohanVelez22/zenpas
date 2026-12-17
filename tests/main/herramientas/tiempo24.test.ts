import { describe, expect, it } from 'vitest'
import { horaHumana } from '../../../src/main/herramientas/integradas/tiempo'
import { ordenRapida, respuestaOrden } from '../../../src/main/cerebro/ordenesRapidas'

describe('formato de hora', () => {
  const d = new Date('2026-12-09T22:05:00Z')
  it('12 horas por defecto y 24 horas si se elige', () => {
    expect(horaHumana(d, 'America/Bogota')).toBe('Son las 5:05 de la tarde del miércoles 9 de diciembre de 2026.')
    expect(horaHumana(d, 'America/Bogota', '24h')).toBe('Son las 17:05 del miércoles 9 de diciembre de 2026.')
  })
  it('la orden rápida de la hora también resume el formato de 24 horas', () => {
    const o = ordenRapida('qué hora es')!
    expect(respuestaOrden(o, 'qué hora es', { ok: true, content: horaHumana(d, 'America/Bogota', '24h') })).toBe('Son las 17:05.')
  })
})

describe('formato_hora', () => {
  it('cambia el ajuste y lo confirma con un ejemplo', async () => {
    const { herramientasTiempo } = await import('../../../src/main/herramientas/integradas/tiempo')
    let ajustes = { timeFormat: '12h' as '12h' | '24h' }
    const settings = { get: () => ajustes, update: (p: { timeFormat: '12h' | '24h' }) => (ajustes = { ...ajustes, ...p }) }
    const entorno = { ahora: () => new Date('2026-12-09T21:15:00Z').getTime() }
    const h = herramientasTiempo({ entorno, settings } as never, {} as never).find((t) => t.name === 'formato_hora')!
    const r = await h.run({ formato: '24h' }, {} as never)
    expect(r.ok).toBe(true)
    expect(ajustes.timeFormat).toBe('24h')
    expect(String(r.content)).toMatch(/24 horas/)
  })
})

describe('resolverZona con lugares en inglés o compuestos', () => {
  it('acepta «Japan/Tokyo», «Tokyo, Japan» y «Japón»', async () => {
    const { resolverZona } = await import('../../../src/main/herramientas/integradas/tiempo')
    expect(resolverZona('Japan/Tokyo')).toBe('Asia/Tokyo')
    expect(resolverZona('Tokyo, Japan')).toBe('Asia/Tokyo')
    expect(resolverZona('Japón')).toBe('Asia/Tokyo')
    expect(resolverZona('Asia/Tokyo')).toBe('Asia/Tokyo')
    expect(resolverZona('Narnia')).toBeNull()
  })
})
