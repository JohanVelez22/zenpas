import { afterEach, describe, expect, it, vi } from 'vitest'
import { crearPuenteCamara } from '../../../src/main/vision/puenteCamara'

afterEach(() => vi.useRealTimers())

describe('puente de cámara', () => {
  it('correlaciona cada respuesta con su petición por id', async () => {
    const ids: string[] = []
    const puente = crearPuenteCamara((id) => ids.push(id))
    const a = puente.capturar()
    const b = puente.capturar()
    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBe(ids[1])
    puente.responder(ids[1]!, new Uint8Array([2, 2]).buffer)
    puente.responder(ids[0]!, new Uint8Array([1]).buffer)
    expect([...(await a)]).toEqual([1])
    expect([...(await b)]).toEqual([2, 2])
  })

  it('ignora ids desconocidos y respuestas tardías', async () => {
    const ids: string[] = []
    const puente = crearPuenteCamara((id) => ids.push(id))
    const p = puente.capturar()
    puente.responder('otro', new ArrayBuffer(3))
    puente.responder(ids[0]!, new Uint8Array([9]))
    puente.responder(ids[0]!, new Uint8Array([7])) // duplicada: sin efecto
    expect([...(await p)]).toEqual([9])
  })

  it('propaga el error del renderer', async () => {
    const ids: string[] = []
    const puente = crearPuenteCamara((id) => ids.push(id))
    const p = puente.capturar()
    puente.responder(ids[0]!, null, 'Permiso de cámara denegado.')
    await expect(p).rejects.toThrow('Permiso de cámara denegado.')
  })

  it('rechaza al vencer el tiempo máximo', async () => {
    vi.useFakeTimers()
    const puente = crearPuenteCamara(() => undefined, 1000)
    const p = puente.capturar()
    const espera = expect(p).rejects.toThrow(/no respondió a tiempo/)
    await vi.advanceTimersByTimeAsync(1001)
    await espera
  })

  it('rechaza si no se puede enviar la petición y al cancelar todas', async () => {
    const roto = crearPuenteCamara(() => {
      throw new Error('ventana cerrada')
    })
    await expect(roto.capturar()).rejects.toThrow(/ventana cerrada/)
    const puente = crearPuenteCamara(() => undefined)
    const p = puente.capturar()
    puente.cancelarTodas('Zenpas se está cerrando.')
    await expect(p).rejects.toThrow('Zenpas se está cerrando.')
  })
})
