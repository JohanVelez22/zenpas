import { describe, expect, it } from 'vitest'
import { parsearVram, SCRIPT_VRAM } from '../../../src/main/sistema/vram'

describe('VRAM leída de Windows', () => {
  it('convierte bytes a GB e ignora la memoria compartida de las integradas', () => {
    expect(parsearVram('VRAM=6442450944')).toBeCloseTo(6, 5)
    expect(parsearVram('VRAM=1073741824')).toBeUndefined()
    expect(parsearVram('VRAM=0')).toBeUndefined()
    expect(parsearVram('nada')).toBeUndefined()
  })
  it('lee el tamaño de 64 bits del registro', () => {
    expect(SCRIPT_VRAM).toContain('HardwareInformation.qwMemorySize')
  })
})
