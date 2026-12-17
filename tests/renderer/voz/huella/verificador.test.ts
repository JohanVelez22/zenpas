import { describe, expect, it, vi } from 'vitest'
import { GestorHuella } from '@renderer/voz/huella/gestor'
import { AlmacenHuellaMemoria, esHuellaValida } from '@renderer/voz/huella/almacen'
import { VerificadorHablante, conTiempo } from '@renderer/voz/huella/verificador'
import { normalizarL2 } from '@renderer/voz/huella/matematicas'
import { MODELO_HUELLA, type Huella } from '@renderer/voz/huella/tipos'
import { silencio, unir, vozSimulada } from '../senales'
import { ExtractorFalso, variante, vectorAleatorio } from './falsos'

const yo = vectorAleatorio(11)
const otro = vectorAleatorio(22)
const comando = unir(silencio(200), vozSimulada(1500, 3), silencio(300))

function huellaDe(v: Float32Array, modelo = MODELO_HUELLA): Huella {
  const u = Array.from(normalizarL2(v))
  return { version: 1, modelo, media: u, muestras: [u, u], consistencia: 0.95, creada: 1 }
}

function verificador(opc: { huella?: Huella | null; cerrada?: boolean; extractor?: ExtractorFalso; ahora?: () => number; esperaMaxMs?: number } = {}) {
  const extractor = opc.extractor ?? new ExtractorFalso()
  const avisos: string[] = []
  const v = new VerificadorHablante({
    extractor: () => extractor,
    huella: () => (opc.huella === undefined ? huellaDe(yo) : opc.huella),
    noObedecerSiFalla: () => opc.cerrada ?? false,
    ahora: opc.ahora,
    esperaMaxMs: opc.esperaMaxMs,
    avisar: (m) => avisos.push(m)
  })
  return { v, extractor, avisos }
}

const ON = { enabled: true, threshold: 0.75 }

describe('verificación del hablante', () => {
  it('desactivada o sin huella: se omite sin llamar al modelo', async () => {
    const { v, extractor } = verificador()
    expect(await v.verificar(comando, { enabled: false, threshold: 0.7 })).toEqual({ tipo: 'omitida' })
    const sin = verificador({ huella: null })
    expect(await sin.v.verificar(comando, ON)).toEqual({ tipo: 'omitida' })
    expect(extractor.llamadas + sin.extractor.llamadas).toBe(0)
  })

  it('acepta mi voz y rechaza otra', async () => {
    const { v, extractor } = verificador()
    extractor.fijo = variante(yo, 5, 0.1)
    const r1 = await v.verificar(comando, ON)
    expect(r1).toMatchObject({ tipo: 'verificada', aceptada: true })
    if (r1.tipo === 'verificada') expect(r1.similitud).toBeGreaterThan(0.9)

    extractor.fijo = otro
    const r2 = await v.verificar(comando, ON)
    expect(r2).toMatchObject({ tipo: 'verificada', aceptada: false })
    if (r2.tipo === 'verificada') expect(r2.similitud).toBeLessThan(0.5)
  })

  it('aplica la histéresis tras una aceptación reciente', async () => {
    let t = 1_000_000
    const { v, extractor } = verificador({ ahora: () => t })
    // vector con similitud ≈ 0,73 con la huella: mezcla de yo y otro ortogonalizado
    const u = normalizarL2(yo)
    const o = normalizarL2(otro)
    const p = u.reduce((s, x, i) => s + x * o[i]!, 0)
    const perp = normalizarL2(o.map((x, i) => x - p * u[i]!))
    const casi = u.map((x, i) => 0.73 * x + Math.sqrt(1 - 0.73 ** 2) * perp[i]!)

    extractor.fijo = casi
    expect(await v.verificar(comando, ON)).toMatchObject({ aceptada: false }) // 0,73 < 0,75
    extractor.fijo = yo
    expect(await v.verificar(comando, ON)).toMatchObject({ aceptada: true })
    t += 20_000
    extractor.fijo = casi
    expect(await v.verificar(comando, ON)).toMatchObject({ aceptada: true, umbralEfectivo: expect.closeTo(0.71) })
  })

  it('fail-open: si el modelo falla deja pasar y avisa', async () => {
    const { v, extractor, avisos } = verificador()
    extractor.fallo = new Error('No se pudo descargar el modelo')
    const r = await v.verificar(comando, ON)
    expect(r).toMatchObject({ tipo: 'fallo', aceptada: true })
    expect(avisos[0]).toMatch(/fail-open/)
  })

  it('fail-closed: si el modelo falla, no obedece', async () => {
    const { v, extractor, avisos } = verificador({ cerrada: true })
    extractor.fallo = new Error('No se pudo descargar el modelo')
    expect(await v.verificar(comando, ON)).toMatchObject({ tipo: 'fallo', aceptada: false })
    expect(avisos[0]).toMatch(/no obedecer/)
  })

  it('un modelo que no termina de cargar cuenta como fallo tras la espera máxima', async () => {
    const abierto = verificador({ esperaMaxMs: 30 })
    abierto.extractor.colgado = true
    expect(await abierto.v.verificar(comando, ON)).toMatchObject({ tipo: 'fallo', aceptada: true, motivo: /tardó/ })
    const cerrado = verificador({ esperaMaxMs: 30, cerrada: true })
    cerrado.extractor.colgado = true
    expect(await cerrado.v.verificar(comando, ON)).toMatchObject({ tipo: 'fallo', aceptada: false })
  })

  it('huella de otro modelo o audio sin voz → fallo (no se compara)', async () => {
    const a = verificador({ huella: huellaDe(yo, 'otro/modelo') })
    a.extractor.fijo = yo
    expect(await a.v.verificar(comando, ON)).toMatchObject({ tipo: 'fallo', motivo: /otro modelo/ })
    const b = verificador({ cerrada: true })
    b.extractor.fijo = yo
    expect(await b.v.verificar(silencio(1000, 0), ON)).toMatchObject({ tipo: 'fallo', aceptada: false })
    expect(b.extractor.llamadas).toBe(0)
  })

  it('conTiempo resuelve, rechaza y caduca', async () => {
    await expect(conTiempo(Promise.resolve(1), 50, 'x')).resolves.toBe(1)
    await expect(conTiempo(Promise.reject(new Error('mal')), 50, 'x')).rejects.toThrow('mal')
    await expect(conTiempo(new Promise(() => undefined), 10, 'caducó')).rejects.toThrow('caducó')
  })
})

describe('gestor de la huella', () => {
  function gestor() {
    const almacen = new AlmacenHuellaMemoria()
    const extractor = new ExtractorFalso()
    const avisar = vi.fn()
    const g = new GestorHuella({ almacen, crearExtractor: () => extractor, avisar, ahora: () => 42 })
    return { g, almacen, extractor, avisar }
  }

  it('guarda media + individuales en el almacén local, compara, verifica y borra', async () => {
    const { g, almacen, extractor } = gestor()
    await g.inicializar()
    expect(g.estado).toMatchObject({ inicializada: true, registrada: false })
    expect(await g.verificar(comando, ON)).toEqual({ tipo: 'omitida' })

    await g.guardar([1, 2, 3, 4, 5].map((s) => variante(yo, s)))
    expect(g.estado).toMatchObject({ registrada: true, muestras: 5, creada: 42 })
    expect(esHuellaValida(almacen.huella)).toBe(true)
    expect(almacen.huella!.muestras).toHaveLength(5)
    expect(almacen.huella!.modelo).toBe(MODELO_HUELLA)

    extractor.fijo = variante(yo, 9, 0.1)
    expect(await g.comparar(comando)).toBeGreaterThan(0.9)
    expect(await g.verificar(comando, ON)).toMatchObject({ tipo: 'verificada', aceptada: true })
    extractor.fijo = otro
    expect(await g.verificar(comando, ON)).toMatchObject({ tipo: 'verificada', aceptada: false })

    await g.borrar()
    expect(g.estado.registrada).toBe(false)
    expect(almacen.huella).toBeNull()
    await expect(g.comparar(comando)).rejects.toThrow(/registrado/)
  })

  it('lee una huella existente al inicializar y descarta las corruptas', async () => {
    const { g, almacen } = gestor()
    almacen.huella = huellaDe(yo)
    await g.inicializar()
    expect(g.estado.registrada).toBe(true)
    expect(esHuellaValida({ version: 1, modelo: 'x', media: [], muestras: [] })).toBe(false)
    expect(esHuellaValida({ ...huellaDe(yo), media: [Number.NaN] })).toBe(false)
  })

  it('la opción fail-closed se guarda y se aplica', async () => {
    const { g, almacen, extractor } = gestor()
    almacen.huella = huellaDe(yo)
    extractor.fallo = new Error('sin modelo')
    expect(await g.verificar(comando, ON)).toMatchObject({ tipo: 'fallo', aceptada: true })
    g.setNoObedecerSiFalla(true)
    expect(g.estado.noObedecerSiFalla).toBe(true)
    expect(await g.verificar(comando, ON)).toMatchObject({ tipo: 'fallo', aceptada: false })
    g.setNoObedecerSiFalla(false)
  })

  it('no guarda con menos de dos frases y rechaza audio sin voz al extraer', async () => {
    const { g } = gestor()
    await expect(g.guardar([yo])).rejects.toThrow()
    await expect(g.extraer(new Float32Array(16000))).rejects.toThrow(/voz/)
  })
})
