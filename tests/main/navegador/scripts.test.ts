import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  scriptClicDirecto,
  scriptDesplazar,
  scriptFijarValor,
  scriptFocoSensible,
  scriptLeer,
  scriptPrepararClic,
  scriptPrepararEscritura,
  scriptValor
} from '../../../src/main/navegador/scripts'

const MALICIOSO = `'); globalThis.pwned = 1; //\` \${globalThis.pwned = 2} </script>"  `

describe('scripts inyectados', () => {
  const todos = [
    scriptLeer(),
    scriptPrepararClic({ texto: MALICIOSO }),
    scriptClicDirecto({ selector: MALICIOSO }),
    scriptPrepararEscritura({ indice: 3 }, MALICIOSO),
    scriptValor({ indice: 1 }),
    scriptFijarValor({ texto: 'x' }, MALICIOSO),
    scriptFocoSensible(),
    scriptDesplazar('abajo')
  ]

  it('son JavaScript válido', () => {
    for (const s of todos) expect(() => new Function(`return ${s}`)).not.toThrow()
  })

  it('los parámetros viajan solo como JSON (sin inyección)', () => {
    const s = scriptPrepararEscritura({ texto: MALICIOSO }, MALICIOSO)
    expect(s).toContain(`var P = ${JSON.stringify({ objetivo: { texto: MALICIOSO }, texto: MALICIOSO })};`)
    // se ejecuta en un contexto sin DOM: falla dentro del try y devuelve un error controlado, sin ejecutar el texto
    const ctx: Record<string, unknown> = {}
    const r = runInNewContext(s, ctx) as { error?: string }
    expect(r.error).toMatch(/^Error en la página/)
    expect(ctx['pwned']).toBeUndefined()
  })

  it('desplazar recibe la dirección y devuelve la posición', () => {
    const llamadas: unknown[] = []
    const ctx = {
      innerHeight: 1000,
      document: { scrollingElement: { scrollTop: 850, scrollHeight: 5000 } },
      scrollBy: (o: unknown) => llamadas.push(['scrollBy', o]),
      scrollTo: (o: unknown) => llamadas.push(['scrollTo', o])
    }
    const r = runInNewContext(scriptDesplazar('abajo'), ctx)
    expect(llamadas).toEqual([['scrollBy', { top: 850, behavior: 'instant' }]])
    expect(r).toEqual({ ok: true, y: 850, alto: 5000, vista: 1000 })
    runInNewContext(scriptDesplazar('fin'), ctx)
    expect(llamadas[1]).toEqual(['scrollTo', { top: 5000, behavior: 'instant' }])
  })

  it('el patrón de campos sensibles llega a la página', () => {
    expect(scriptLeer()).toContain('RE_SENSIBLE = new RegExp(')
    expect(scriptLeer()).toContain('cc-[a-z-]+')
  })
})
