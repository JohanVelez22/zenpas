import { describe, expect, it } from 'vitest'
import { entradaDeConsolaRenderer } from '../../../src/main/registro'

describe('entradaDeConsolaRenderer (consola de las ventanas → Registro)', () => {
  it('la información de la voz de Zenpas entra en el módulo voz', () => {
    expect(entradaDeConsolaRenderer('info', '[zenpas/voz] Voz detectada (2.0 s, modo escuchando)')).toEqual({
      level: 'info',
      source: 'voz',
      message: 'Voz detectada (2.0 s, modo escuchando)'
    })
    expect(entradaDeConsolaRenderer('info', '[zenpas/huella] lista')?.source).toBe('huella')
  })
  it('errores y avisos siempre, con el archivo de origen', () => {
    expect(entradaDeConsolaRenderer('error', 'Uncaught TypeError: x is undefined', 'file:///C:/app.asar/out/renderer/assets/App-1.js', 12)).toEqual({
      level: 'error',
      source: 'interfaz',
      message: 'Uncaught TypeError: x is undefined',
      detail: 'App-1.js:12'
    })
    expect(entradaDeConsolaRenderer('warning', '[zenpas/voz] No se pudo abrir el micrófono')?.level).toBe('aviso')
  })
  it('descarta información ajena y avisos de seguridad de Electron', () => {
    expect(entradaDeConsolaRenderer('info', 'Download the React DevTools')).toBeNull()
    expect(entradaDeConsolaRenderer('info', 'onnxruntime: algo')).toBeNull()
    expect(entradaDeConsolaRenderer('debug', '[zenpas/voz] x')).toBeNull()
    expect(entradaDeConsolaRenderer('warning', 'Electron Security Warning (Insecure Content-Security-Policy)')).toBeNull()
  })
})
