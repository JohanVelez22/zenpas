import { describe, expect, it, vi } from 'vitest'
import type { PeticionPiper, RespuestaPiper } from '@renderer/voz/mensajesPiper'
import { ClienteVozNeural, esCancelacion, estadoVoces } from '@renderer/voz/vozNeural'
import { VOCES_NEURALES } from '@renderer/voz/vocesNeurales'

/** Worker falso que simula el de Piper en memoria. */
class WorkerFalso {
  onmessage: ((e: MessageEvent<RespuestaPiper>) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  guardados = new Set<string>()
  recibidas: PeticionPiper[] = []
  fallarDescarga = false
  terminado = false

  private responder(r: RespuestaPiper): void {
    queueMicrotask(() => this.onmessage?.({ data: r } as MessageEvent<RespuestaPiper>))
  }

  postMessage(m: PeticionPiper): void {
    this.recibidas.push(m)
    if (m.tipo === 'cancelar') return
    const id = m.id
    switch (m.tipo) {
      case 'listar':
        return this.responder({ tipo: 'ok', id, modelos: [...this.guardados] })
      case 'descargar':
      case 'cargar':
        if (this.fallarDescarga) return this.responder({ tipo: 'error', id, mensaje: 'no se pudo conectar con huggingface.co' })
        for (const p of [0.25, 0.5, 1]) this.responder({ tipo: 'progreso', id, progreso: p })
        this.guardados.add(m.archivos.modelo)
        return this.responder({ tipo: 'ok', id, modelos: [...this.guardados] })
      case 'borrar':
        this.guardados.delete(m.modelo)
        return this.responder({ tipo: 'ok', id, modelos: [...this.guardados] })
      case 'sintetizar':
        this.guardados.add(m.archivos.modelo)
        if (m.texto === 'cancelar') return this.responder({ tipo: 'error', id, mensaje: 'Síntesis cancelada.', cancelado: true })
        return this.responder({
          tipo: 'audio',
          id,
          pcm: new Float32Array(Math.round(100 * m.escalaLongitud)),
          frecuencia: 22050
        })
      case 'diagnostico':
        return this.responder({ tipo: 'ok', id, info: { almacen: 'memoria' } })
    }
  }

  terminate(): void {
    this.terminado = true
  }
}

function crear() {
  const w = new WorkerFalso()
  const cargas: number[] = []
  const listas: ReturnType<typeof estadoVoces>[] = []
  const c = new ClienteVozNeural(
    { onCarga: (p) => cargas.push(p), onVoces: (v) => listas.push(v) },
    () => w as unknown as Worker
  )
  return { w, c, cargas, listas }
}

describe('estadoVoces', () => {
  it('marca como descargadas las voces cuyo modelo está guardado (incluidas variantes de locutor)', () => {
    const lista = estadoVoces(['es_ES-sharvard-medium'])
    expect(lista).toHaveLength(VOCES_NEURALES.length)
    expect(lista.filter((v) => v.descargada).map((v) => v.id)).toEqual(['es_ES-sharvard-medium', 'es_ES-sharvard-medium#1'])
    const v = lista[0]!
    expect(Object.keys(v)).toEqual(
      expect.arrayContaining(['id', 'nombre', 'acento', 'genero', 'calidad', 'tamanoMB', 'descargada'])
    )
  })
})

describe('ClienteVozNeural', () => {
  it('refrescar consulta las voces guardadas', async () => {
    const { w, c, listas } = crear()
    w.guardados.add('es_MX-claude-high')
    const voces = await c.refrescar()
    expect(voces.find((v) => v.id === 'es_MX-claude-high')?.descargada).toBe(true)
    expect(voces.find((v) => v.id === 'es_ES-davefx-medium')?.descargada).toBe(false)
    expect(listas).toHaveLength(1)
    // sin cambios no vuelve a emitir
    await c.refrescar()
    expect(listas).toHaveLength(1)
  })

  it('descargar informa del progreso y actualiza el estado', async () => {
    const { c, cargas } = crear()
    await c.descargar('es_ES-davefx-medium')
    expect(cargas).toEqual([0, 0.25, 0.5, 1, 1])
    expect(c.voces.find((v) => v.id === 'es_ES-davefx-medium')?.descargada).toBe(true)
  })

  it('descargas simultáneas de la misma voz se unifican', async () => {
    const { w, c } = crear()
    await Promise.all([c.descargar('es_MX-ald-medium'), c.descargar('es_MX-ald-medium')])
    expect(w.recibidas.filter((m) => m.tipo === 'descargar')).toHaveLength(1)
  })

  it('borrar quita la voz', async () => {
    const { c } = crear()
    await c.cargar('es_MX-claude-high')
    expect(c.modeloCargado).toBe('es_MX-claude-high')
    await c.borrar('es_MX-claude-high')
    expect(c.voces.find((v) => v.id === 'es_MX-claude-high')?.descargada).toBe(false)
    expect(c.modeloCargado).toBe('')
  })

  it('cargar no repite si ya está cargada', async () => {
    const { w, c } = crear()
    await c.cargar('es_ES-davefx-medium')
    await c.cargar('es_ES-davefx-medium')
    expect(w.recibidas.filter((m) => m.tipo === 'cargar')).toHaveLength(1)
  })

  it('sintetizar envía locutor y escala de longitud', async () => {
    const { w, c } = crear()
    const a = await c.sintetizar('es_ES-sharvard-medium#1', 'Hola.', 0.8)
    expect(a.frecuencia).toBe(22050)
    expect(a.pcm.length).toBe(80)
    const m = w.recibidas.find((x) => x.tipo === 'sintetizar') as Extract<PeticionPiper, { tipo: 'sintetizar' }>
    expect(m.locutor).toBe(1)
    expect(m.archivos.modelo).toBe('es_ES-sharvard-medium')
    expect(m.escalaLongitud).toBe(0.8)
  })

  it('propaga errores claros y cancelaciones', async () => {
    const { w, c } = crear()
    w.fallarDescarga = true
    await expect(c.descargar('es_ES-davefx-medium')).rejects.toThrow(/huggingface\.co/)
    const e = await c.sintetizar('es_ES-davefx-medium', 'cancelar', 1).catch((x: unknown) => x)
    expect(esCancelacion(e)).toBe(true)
    await expect(c.sintetizar('no-existe', 'hola', 1)).rejects.toThrow(/no existe/)
  })

  it('si el worker se cae, rechaza lo pendiente y se puede volver a usar', async () => {
    const { w, c } = crear()
    const p = new Promise<void>((resolve, reject) => {
      // petición que nunca responde
      w.postMessage = vi.fn()
      c.refrescar().then(() => reject(new Error('no debía resolver')), (e: Error) => {
        expect(e.message).toMatch(/falló/)
        resolve()
      })
    })
    w.onerror?.({ message: 'boom', preventDefault() {} } as ErrorEvent)
    await p
    expect(w.terminado).toBe(true)
  })
})
