import { describe, expect, it } from 'vitest'
import { RegistroHuella } from '@renderer/voz/huella/registro'
import { FRASES_REGISTRO } from '@renderer/voz/huella/frases'
import { coseno, mediaNormalizada } from '@renderer/voz/huella/matematicas'
import { silencio, unir, vozSimulada } from '../senales'
import { ExtractorFalso, variante, vectorAleatorio } from './falsos'

const frase = (semilla: number): Float32Array => unir(silencio(300), vozSimulada(2200, semilla), silencio(400))

function montar(extractor = new ExtractorFalso()) {
  let guardados: Float32Array[] | null = null
  const r = new RegistroHuella({
    extraer: (a) => extractor.extraer(a),
    guardar: async (v) => {
      guardados = v
    }
  })
  return { r, extractor, guardados: () => guardados }
}

describe('registro de la huella', () => {
  const base = vectorAleatorio(5)

  it('son 5 frases variadas en español', () => {
    expect(FRASES_REGISTRO).toHaveLength(5)
    expect(new Set(FRASES_REGISTRO).size).toBe(5)
    for (const f of FRASES_REGISTRO) expect(f.length).toBeGreaterThan(30)
  })

  it('flujo completo: 5 frases coherentes → guarda las 5 y termina', async () => {
    const { r, extractor, guardados } = montar()
    extractor.cola = [1, 2, 3, 4, 5].map((s) => variante(base, s))
    const vistos: number[] = []
    r.suscribir((e) => vistos.push(e.indice))
    for (let i = 0; i < 5; i++) {
      expect(r.estado.indice).toBe(i)
      expect(r.estado.fase).toBe('grabando')
      const res = await r.procesarFrase(frase(i + 1))
      expect(res.ok).toBe(true)
      if (res.ok) expect(res.completo).toBe(i === 4)
    }
    expect(r.estado.fase).toBe('completo')
    expect(r.hechas).toBe(5)
    expect(guardados()).toHaveLength(5)
    expect(r.estado.consistencia).toBeGreaterThan(0.9)
    expect(vistos).toContain(4)
    // la media guardada se parece a la persona
    expect(coseno(mediaNormalizada(guardados()!), base)).toBeGreaterThan(0.95)
  })

  it('una frase con muy poca voz se pide otra vez sin llamar al modelo', async () => {
    const { r, extractor } = montar()
    const res = await r.procesarFrase(unir(silencio(1500), vozSimulada(400, 2), silencio(500)))
    expect(res).toMatchObject({ ok: false, motivo: 'corta' })
    expect(r.estado.indice).toBe(0)
    expect(r.estado.mensaje).toMatch(/muy poco/)
    expect(extractor.llamadas).toBe(0)
  })

  it('pide repetir solo la frase atípica y luego guarda', async () => {
    const { r, extractor, guardados } = montar()
    extractor.cola = [variante(base, 1), variante(base, 2), vectorAleatorio(4242), variante(base, 4), variante(base, 5)]
    for (let i = 0; i < 4; i++) await r.procesarFrase(frase(i))
    const res = await r.procesarFrase(frase(9))
    expect(res).toMatchObject({ ok: false, motivo: 'atipica' })
    expect(r.estado.indice).toBe(2)
    expect(r.estado.estados[2]).toBe('repetir')
    expect(r.estado.estados.filter((e) => e === 'ok')).toHaveLength(4)
    expect(r.estado.mensaje).toMatch(/frase 3/)
    expect(guardados()).toBeNull()

    extractor.cola = [variante(base, 33)]
    const fin = await r.procesarFrase(frase(10))
    expect(fin).toEqual({ ok: true, completo: true })
    expect(r.estado.fase).toBe('completo')
    expect(guardados()).toHaveLength(5)
  })

  it('agotadas las repeticiones descarta la atípica si el resto es coherente', async () => {
    const { r, extractor, guardados } = montar()
    const extrana = (s: number) => vectorAleatorio(5000 + s)
    extractor.cola = [variante(base, 1), variante(base, 2), extrana(1), variante(base, 4), variante(base, 5), extrana(2), extrana(3)]
    for (let i = 0; i < 5; i++) await r.procesarFrase(frase(i))
    expect(r.estado.rondas).toBe(1)
    await r.procesarFrase(frase(20)) // ronda 2: sigue rara
    expect(r.estado.rondas).toBe(2)
    const res = await r.procesarFrase(frase(21)) // sin más rondas
    expect(res).toEqual({ ok: true, completo: true })
    expect(guardados()).toHaveLength(4)
  })

  it('si las frases no se parecen entre sí, falla con un consejo', async () => {
    const { r, extractor } = montar()
    extractor.cola = Array.from({ length: 9 }, (_, i) => vectorAleatorio(100 + i))
    let res
    for (let k = 0; k < 9 && r.estado.fase === 'grabando'; k++) res = await r.procesarFrase(frase(k))
    expect(r.estado.fase).toBe('fallido')
    expect(res).toMatchObject({ ok: false, motivo: 'inconsistente' })
    expect(r.estado.mensaje).toMatch(/silencioso/)
  })

  it('un error del modelo deja repetir la misma frase', async () => {
    const { r, extractor } = montar()
    extractor.fallo = new Error('modelo no disponible')
    const res = await r.procesarFrase(frase(1))
    expect(res).toMatchObject({ ok: false, motivo: 'error' })
    expect(r.estado.fase).toBe('grabando')
    expect(r.estado.indice).toBe(0)
    extractor.fallo = null
    extractor.fijo = base
    expect((await r.procesarFrase(frase(1))).ok).toBe(true)
    expect(r.estado.indice).toBe(1)
  })

  it('si guardar falla, el registro queda fallido', async () => {
    const extractor = new ExtractorFalso()
    extractor.cola = [1, 2, 3, 4, 5].map((s) => variante(base, s))
    const r = new RegistroHuella({
      extraer: (a) => extractor.extraer(a),
      guardar: () => Promise.reject(new Error('IndexedDB llena'))
    })
    for (let i = 0; i < 5; i++) await r.procesarFrase(frase(i))
    expect(r.estado.fase).toBe('fallido')
    expect(r.estado.mensaje).toMatch(/IndexedDB llena/)
    expect((await r.procesarFrase(frase(1))).ok).toBe(false)
  })
})
