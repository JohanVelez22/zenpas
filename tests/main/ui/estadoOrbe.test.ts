import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrbState } from '@shared/types'
import { crearEstadoOrbe } from '../../../src/main/estadoOrbe'

describe('estado del orbe en el proceso principal', () => {
  afterEach(() => vi.useRealTimers())
  it('«error» vuelve solo a «reposo» (la barra de título no se queda en Error)', () => {
    vi.useFakeTimers()
    const enviados: OrbState[] = []
    const setOrb = crearEstadoOrbe((s) => enviados.push(s), 4000)
    setOrb('error')
    vi.advanceTimersByTime(3999)
    expect(enviados).toEqual(['error'])
    vi.advanceTimersByTime(1)
    expect(enviados).toEqual(['error', 'reposo'])
  })
  it('no pisa un estado posterior al error', () => {
    vi.useFakeTimers()
    const enviados: OrbState[] = []
    const setOrb = crearEstadoOrbe((s) => enviados.push(s), 4000)
    setOrb('error')
    setOrb('pensando')
    vi.advanceTimersByTime(10000)
    expect(enviados).toEqual(['error', 'pensando'])
  })
})
