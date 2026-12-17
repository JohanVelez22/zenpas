import { describe, expect, it } from 'vitest'
import { elegirVoz, listarVoces, puntuarVoz, type VozSistema } from '@renderer/voz/vocesSistema'

const v = (name: string, lang: string, localService = true): VozSistema => ({ name, lang, voiceURI: name, localService })

const VOCES: VozSistema[] = [
  v('Microsoft David - English (United States)', 'en-US'),
  v('Microsoft Helena - Spanish (Spain)', 'es-ES'),
  v('Microsoft Sabina - Spanish (Mexico)', 'es-MX'),
  v('Microsoft Elvira Online (Natural) - Spanish (Spain)', 'es-ES', false),
  v('Microsoft Dalia Online (Natural) - Spanish (Mexico)', 'es-MX', false),
  v('Microsoft Jenny Online (Natural) - English (United States)', 'en-US', false)
]

describe('elegirVoz', () => {
  it('prioriza voces Natural/Online en español y luego es-MX', () => {
    expect(elegirVoz(VOCES, '', 'es')?.name).toBe('Microsoft Dalia Online (Natural) - Spanish (Mexico)')
  })
  it('sin voces naturales prefiere es-MX sobre es-ES', () => {
    expect(elegirVoz(VOCES.filter((x) => !x.name.includes('Natural')), '', 'es')?.name).toContain('Sabina')
  })
  it('respeta la región pedida', () => {
    expect(elegirVoz(VOCES, '', 'es-ES')?.name).toContain('Elvira')
  })
  it('usa la voz preferida por nombre exacto o parcial', () => {
    expect(elegirVoz(VOCES, 'Microsoft Helena - Spanish (Spain)', 'es')?.name).toContain('Helena')
    expect(elegirVoz(VOCES, 'sabina', 'es')?.name).toContain('Sabina')
  })
  it('si la preferida no existe, elige la mejor', () => {
    expect(elegirVoz(VOCES, 'No existe', 'es')?.name).toContain('Dalia')
  })
  it('sin voces del idioma devuelve la predeterminada; sin voces, null', () => {
    const solo = [v('Microsoft David', 'en-US'), { ...v('Microsoft Zira', 'en-US'), default: true }]
    expect(elegirVoz(solo, '', 'es')?.name).toBe('Microsoft Zira')
    expect(elegirVoz([], '', 'es')).toBeNull()
  })
  it('acepta idiomas con guion bajo', () => {
    expect(puntuarVoz(v('X', 'es_CO'), 'es')).toBeGreaterThan(0)
    expect(puntuarVoz(v('X', 'en_US'), 'es')).toBe(-Infinity)
  })
})

describe('listarVoces', () => {
  it('ordena primero las mejores del idioma', () => {
    const l = listarVoces(VOCES, 'es')
    expect(l[0]!.nombre).toContain('Dalia')
    expect(l.at(-1)!.idioma).toBe('en-US')
    expect(l[0]).toEqual({ id: VOCES[4]!.voiceURI, nombre: VOCES[4]!.name, idioma: 'es-MX' })
  })
})
