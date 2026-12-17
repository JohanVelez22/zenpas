import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crearAtenuador, scriptAtenuar, scriptRestaurar } from '../../../src/main/voz/atenuarMedios'

const decodificar = (args: string[]): string => Buffer.from(args[args.length - 1]!, 'base64').toString('utf16le')

describe('bajar la música mientras escucha', () => {
  it('scripts: baja al 30 % y solo devuelve si nadie tocó el volumen', () => {
    expect(scriptAtenuar()).toContain('$v * 0.3')
    expect(scriptRestaurar(0.8, 0.24)).toContain('[Math]::Abs($v - 0.2400) -lt 0.02')
    expect(scriptRestaurar(0.8, 0.24)).toContain('[ZenpasAudio]::Volume = [float]0.8000')
  })
  it('baja, devuelve y guarda el volumen original en disco mientras está bajada', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-at-'))
    const scripts: string[] = []
    const ejecutor = async (_a: string, args: string[]) => {
      const s = decodificar(args)
      scripts.push(s)
      return { stdout: s.includes('$v * 0.3') ? 'BAJADO|0.8|0.24' : 'RESTAURADO', stderr: '', code: 0 }
    }
    const a = crearAtenuador({ ejecutor, dataDir: dir, plataforma: 'win32' })
    await a.atenuar()
    expect(existsSync(join(dir, 'volumen-atenuado.json'))).toBe(true)
    await a.atenuar() // ya está bajada: no se repite
    expect(scripts.length).toBe(1)
    await a.restaurar()
    expect(scripts.at(-1)).toContain('[float]0.8000')
    expect(existsSync(join(dir, 'volumen-atenuado.json'))).toBe(false)
  })
  it('si termina de escuchar antes de bajarla, la devuelve enseguida; y al arrancar recupera la que quedó baja', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-at-'))
    const scripts: string[] = []
    const ejecutor = async (_a: string, args: string[]) => {
      const s = decodificar(args)
      scripts.push(s)
      return { stdout: s.includes('$v * 0.3') ? 'BAJADO|0.5|0.15' : 'RESTAURADO', stderr: '', code: 0 }
    }
    const a = crearAtenuador({ ejecutor, dataDir: dir, plataforma: 'win32' })
    const p = a.atenuar()
    void a.restaurar()
    await p
    await a.listo()
    expect(scripts.length).toBe(0) // se canceló antes de empezar
    writeFileSync(join(dir, 'volumen-atenuado.json'), JSON.stringify({ original: 0.7, bajado: 0.21 }))
    const b = crearAtenuador({ ejecutor, dataDir: dir, plataforma: 'win32' })
    await b.listo()
    expect(scripts.at(-1)).toContain('[float]0.7000')
  })
  it('fuera de Windows no hace nada', async () => {
    let llamadas = 0
    const a = crearAtenuador({ ejecutor: async () => (llamadas++, { stdout: '', stderr: '', code: 0 }), dataDir: tmpdir(), plataforma: 'linux' })
    await a.atenuar()
    await a.restaurar()
    expect(llamadas).toBe(0)
  })
})

describe('la vuelta del volumen espera un poco', () => {
  it('si vuelve a escuchar enseguida (ruido), no sube y baja; una orden de volumen la devuelve ya', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zp-at-'))
    const scripts: string[] = []
    const ejecutor = async (_a: string, args: string[]) => {
      const s = decodificar(args)
      scripts.push(s.includes('$v * 0.3') ? 'bajar' : 'devolver')
      return { stdout: s.includes('$v * 0.3') ? 'BAJADO|0.9|0.27' : 'RESTAURADO', stderr: '', code: 0 }
    }
    const a = crearAtenuador({ ejecutor, dataDir: dir, plataforma: 'win32' })
    await a.atenuar()
    void a.restaurar()
    await a.atenuar() // sigue escuchando tras un ruido
    expect(scripts).toEqual(['bajar'])
    void a.restaurar()
    await a.listo() // «sube el volumen»: no espera la pausa
    expect(scripts).toEqual(['bajar', 'devolver'])
  })
})
