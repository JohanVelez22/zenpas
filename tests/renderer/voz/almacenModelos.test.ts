import { describe, expect, it } from 'vitest'
import { AlmacenMemoria, descargar, ProgresoCombinado } from '@renderer/voz/almacenModelos'

function respuesta(bytes: number, trozo = 1000, conLongitud = true, estado = 200): Response {
  const datos = new Uint8Array(bytes).map((_, i) => i % 251)
  let pos = 0
  const cuerpo = new ReadableStream<Uint8Array>({
    pull(c) {
      if (pos >= datos.length) return c.close()
      c.enqueue(datos.slice(pos, pos + trozo))
      pos += trozo
    }
  })
  return new Response(cuerpo, { status: estado, headers: conLongitud ? { 'Content-Length': String(bytes) } : {} })
}

describe('descargar', () => {
  it('informa del progreso y devuelve los bytes', async () => {
    const progreso: number[] = []
    const datos = await descargar(['https://huggingface.co/a.onnx'], {
      fetch: (async () => respuesta(5000)) as typeof fetch,
      onProgreso: (r, t) => progreso.push(r / t)
    })
    expect(datos.byteLength).toBe(5000)
    expect(new Uint8Array(datos)[300]).toBe(300 % 251)
    expect(progreso[0]).toBeCloseTo(0.2)
    expect(progreso.at(-1)).toBe(1)
    expect(progreso).toEqual([...progreso].sort((a, b) => a - b))
  })

  it('usa el total aproximado si el servidor no envía Content-Length', async () => {
    const progreso: number[] = []
    await descargar(['https://x/a'], {
      fetch: (async () => respuesta(4000, 1000, false)) as typeof fetch,
      bytesAprox: 8000,
      onProgreso: (r, t) => progreso.push(r / t)
    })
    expect(progreso[0]).toBeCloseTo(0.125)
    expect(progreso.at(-1)).toBe(1)
  })

  it('pasa a la siguiente URL si la primera falla', async () => {
    const pedidas: string[] = []
    const datos = await descargar(['https://espejo/a', 'https://oficial/a'], {
      fetch: (async (url: string) => {
        pedidas.push(url)
        return url.includes('espejo') ? new Response('no', { status: 404 }) : respuesta(100)
      }) as typeof fetch
    })
    expect(pedidas).toEqual(['https://espejo/a', 'https://oficial/a'])
    expect(datos.byteLength).toBe(100)
  })

  it('error claro si ninguna funciona (p. ej. proxy o sin red)', async () => {
    const e = await descargar(['https://huggingface.co/a', 'https://cdn.jsdelivr.net/b'], {
      fetch: (async () => {
        throw new TypeError('Failed to fetch')
      }) as typeof fetch
    }).catch((x: Error) => x)
    expect(e).toBeInstanceOf(Error)
    expect((e as Error).message).toContain('huggingface.co')
    expect((e as Error).message).toContain('cdn.jsdelivr.net')
    expect((e as Error).message).toMatch(/no se pudo conectar/)
  })
})

describe('ProgresoCombinado', () => {
  it('combina por bytes y no retrocede al registrar todo al principio', () => {
    const valores: number[] = []
    const p = new ProgresoCombinado((v) => valores.push(v))
    p.registrar('modelo', 900)
    p.registrar('datos', 100)
    p.actualizar('datos', 100, 100)
    expect(p.valor).toBeCloseTo(0.1)
    p.actualizar('modelo', 450, 900)
    expect(p.valor).toBeCloseTo(0.55)
    p.completar('modelo')
    expect(p.valor).toBe(1)
    expect(valores).toEqual([...valores].sort((a, b) => a - b))
  })
})

describe('AlmacenMemoria', () => {
  it('guarda, lista y borra', async () => {
    const a = new AlmacenMemoria()
    await a.escribir('x.onnx', new ArrayBuffer(4))
    expect(await a.listar()).toEqual(['x.onnx'])
    expect((await a.leer('x.onnx'))?.byteLength).toBe(4)
    await a.borrar('x.onnx')
    expect(await a.leer('x.onnx')).toBeNull()
  })
})
