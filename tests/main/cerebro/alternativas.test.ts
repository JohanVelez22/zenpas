import { describe, expect, it } from 'vitest'
import { esLocal, idAlternativo, limitesEspera, ordenarCandidatos, type Candidato } from '../../../src/main/cerebro/alternativas'
import { provider } from './utilidades'

const GB = 1024 ** 3
const ollama = (modelo: string, tamano: number): Candidato => ({
  config: provider('ollama', { id: idAlternativo('ollama', modelo), model: modelo }),
  tamano
})
const ids = (c: Candidato[]): string[] => c.map((x) => x.config.id)

describe('ordenarCandidatos', () => {
  const actual: Candidato = { config: provider('ollama', { model: 'qwen3:8b' }), tamano: 5 * GB }
  const nube: Candidato[] = [{ config: provider('groq') }, { config: provider('anthropic') }, { config: provider('openai') }]
  const locales: Candidato[] = [ollama('qwen3:4b', 2.5 * GB), ollama('qwen3:1.7b', 1.4 * GB), ollama('qwen3:14b', 9 * GB), { config: provider('lmstudio') }]

  it('si el modelo tarda: primero la nube con clave (la más capaz) y luego modelos locales más pequeños', () => {
    const r = ids(ordenarCandidatos([...locales, ...nube], 'lento', actual))
    expect(r.slice(0, 3)).toEqual(['anthropic', 'openai', 'groq'])
    // el de 14 GB no cabe donde ya no cabía el de 8: fuera; de los pequeños, el mayor primero
    expect(r.slice(3)).toEqual(['ollama#qwen3:4b', 'ollama#qwen3:1.7b', 'lmstudio'])
  })

  it('si el servidor está caído: otros motores locales primero y ningún modelo del mismo servidor', () => {
    const r = ids(ordenarCandidatos([...nube, ...locales, { config: provider('local') }], 'caido', actual))
    expect(r).toEqual(['local', 'lmstudio', 'anthropic', 'openai', 'groq'])
  })

  it('si el modelo falla (p. ej. sin memoria de vídeo): un modelo más pequeño del mismo Ollama antes que la nube', () => {
    const r = ids(ordenarCandidatos([...nube, ...locales], 'error', actual))
    expect(r.slice(0, 3)).toEqual(['ollama#qwen3:4b', 'ollama#qwen3:1.7b', 'lmstudio'])
  })

  it('los modelos «de código» van al final: no usan herramientas (caso real: «Abriendo Word...» sin abrirlo)', () => {
    const local: Candidato = { config: provider('local', { model: 'qwen3-4b' }), tamano: 2.3 * GB }
    const r = ids(ordenarCandidatos([ollama('qwen2.5-coder:latest', 4.7 * GB), ollama('qwen3-vl:4b', 3.3 * GB)], 'lento', local))
    expect(r).toEqual(['ollama#qwen3-vl:4b', 'ollama#qwen2.5-coder:latest'])
  })

  it('un proveedor propio en localhost cuenta como local', () => {
    expect(esLocal(provider('mio', { kind: 'custom', baseUrl: 'http://127.0.0.1:8080/v1' }))).toBe(true)
    expect(esLocal(provider('deepseek', { kind: 'custom', baseUrl: 'https://api.deepseek.com/v1' }))).toBe(false)
  })

  it('los locales tienen más margen que la nube', () => {
    expect(limitesEspera(provider('local')).primeraRespuestaMs).toBeGreaterThan(limitesEspera(provider('openai')).primeraRespuestaMs)
  })
})
