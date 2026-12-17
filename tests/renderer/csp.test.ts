/**
 * Regresión de la 0.3.0: el micrófono no funcionaba porque la CSP no permitía cargar el
 * AudioWorklet de captura, que se crea desde un Blob (ver voz/captura.ts).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const html = readFileSync('src/renderer/index.html', 'utf8')
const csp = /Content-Security-Policy"\s*content="([^"]+)"/.exec(html)?.[1] ?? ''
const directiva = (nombre: string): string[] => (csp.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === nombre) ?? []).slice(1)

describe('CSP del renderer', () => {
  it('script-src permite blob: (AudioWorklet del micrófono)', () => {
    expect(readFileSync('src/renderer/src/voz/captura.ts', 'utf8')).toContain('URL.createObjectURL(new Blob([CODIGO_WORKLET]')
    expect(directiva('script-src')).toContain('blob:')
  })
  it('sigue sin permitir scripts remotos ni eval', () => {
    const s = directiva('script-src')
    expect(s.some((x) => x.startsWith('http'))).toBe(false)
    expect(s).not.toContain("'unsafe-eval'")
    expect(s).not.toContain("'unsafe-inline'")
  })
  it('workers de Whisper/huella cargan onnxruntime desde la app (no desde cdn.jsdelivr.net)', () => {
    for (const f of ['src/renderer/src/voz/whisper.worker.ts', 'src/renderer/src/voz/huella/huella.worker.ts']) {
      expect(readFileSync(f, 'utf8')).toContain('usarOrtLocal()')
    }
  })
})
