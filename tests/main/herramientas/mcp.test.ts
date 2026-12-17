import { describe, expect, it } from 'vitest'
import { crearGestorMcp, expandirVariables, formatearResultadoMcp, nombreMcp, slug, type ClienteMcp, type FabricaMcp } from '../../../src/main/herramientas/mcp'
import { PLANTILLAS_MCP, pendientesMcp } from '../../../src/shared/plantillasMcp'

describe('MCP', () => {
  it('genera nombres válidos, cortos y únicos', () => {
    const usados = new Set<string>()
    const a = nombreMcp('Mi Servidor Ñandú 12345678901234567890', 'leer archivo', usados)
    expect(a).toMatch(/^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/)
    expect(a.length).toBeLessThanOrEqual(64)
    const b = nombreMcp('Mi Servidor Ñandú 12345678901234567890', 'leer.archivo', usados)
    expect(b).not.toBe(a)
    expect(slug('', 5)).toBe('x')
  })

  it('convierte resultados de tools/call en texto', () => {
    expect(formatearResultadoMcp({ content: [{ type: 'text', text: 'hola' }, { type: 'image', mimeType: 'image/png', data: '' }] })).toEqual({ ok: true, content: 'hola\n[imagen image/png]' })
    expect(formatearResultadoMcp({ content: [{ type: 'text', text: 'falló' }], isError: true }).ok).toBe(false)
  })

  it('conecta, expone herramientas, reacciona a cambios y cierra', async () => {
    const cerrados: string[] = []
    const fabrica: FabricaMcp = {
      cliente(): ClienteMcp {
        let id = ''
        return {
          async connect(t) {
            id = (t as unknown as { id: string }).id
          },
          async listTools() {
            return { tools: [{ name: 'eco', description: 'Repite', inputSchema: { type: 'object', properties: { t: { type: 'string' } } } }] }
          },
          async callTool(p) {
            return { content: [{ type: 'text', text: `${id}:${String(p.arguments?.['t'])}` }] }
          },
          async close() {
            cerrados.push(id)
          }
        }
      },
      transporte: (c) => ({ transporte: { id: c.id } as never })
    }
    const g = crearGestorMcp({ fabrica })
    await g.sincronizar([{ id: 'srv', name: 'Servidor', command: 'x', enabled: true }, { id: 'off', name: 'Off', command: 'y', enabled: false }])
    await new Promise((r) => setTimeout(r, 10))
    expect(g.status()).toEqual([
      { id: 'srv', connected: true, tools: ['mcp__srv__eco'] },
      { id: 'off', connected: false, tools: [], error: 'Desactivado' }
    ])
    const h = g.herramientas()[0]!
    expect(h.risk).toBe('moderado')
    expect((await h.run({ t: 'hola' }, { signal: new AbortController().signal, conversationId: '' })).content).toBe('srv:hola')
    await g.sincronizar([{ id: 'srv', name: 'Servidor', command: 'otro', enabled: true }])
    expect(cerrados).toContain('srv')
    await g.cerrar()
    expect(g.herramientas()).toEqual([])
  })

  it('informa del error si no puede conectar', async () => {
    const fabrica: FabricaMcp = {
      cliente: () => ({ connect: async () => { throw new Error('no arranca') }, listTools: async () => ({ tools: [] }), callTool: async () => ({}), close: async () => undefined }),
      transporte: () => ({ transporte: {} as never })
    }
    const g = crearGestorMcp({ fabrica })
    const r = await g.reconnect('nada')
    expect(r.error).toContain('No existe')
    await g.sincronizar([{ id: 's', name: 'S', command: 'x', enabled: true }])
    await new Promise((r) => setTimeout(r, 10))
    expect(g.status()[0]).toMatchObject({ connected: false, error: expect.stringContaining('no arranca') })
    await g.cerrar()
  })
})

describe('plantillas MCP', () => {
  it('son válidas y piden lo que falta', () => {
    const ids = new Set<string>()
    for (const p of PLANTILLAS_MCP) {
      expect(ids.has(p.id)).toBe(false)
      ids.add(p.id)
      expect(!!p.config.url !== !!p.config.command).toBe(true)
      if (p.config.url) expect(new URL(p.config.url).protocol).toBe('https:')
      if (p.enlace) expect(p.enlace.url.startsWith('https://')).toBe(true)
    }
    const gh = PLANTILLAS_MCP.find((p) => p.id === 'github')!
    expect(pendientesMcp(gh.config)).toEqual(['Authorization'])
    expect(pendientesMcp({ headers: { Authorization: 'Bearer abc' } })).toEqual([])
    expect(pendientesMcp({ env: { NOTION_TOKEN: '' } })).toEqual(['NOTION_TOKEN'])
  })

  it('expande variables de Windows y ~ en los argumentos', () => {
    const env = { USERPROFILE: 'C:\\Users\\ana', AppData: 'C:\\Users\\ana\\AppData\\Roaming' }
    expect(expandirVariables('%USERPROFILE%\\Documents', env)).toBe('C:\\Users\\ana\\Documents')
    expect(expandirVariables('%APPDATA%\\x', env)).toBe('C:\\Users\\ana\\AppData\\Roaming\\x')
    expect(expandirVariables('%NO_EXISTE%', env)).toBe('%NO_EXISTE%')
    expect(expandirVariables('~\\Escritorio', env)).toBe('C:\\Users\\ana\\Escritorio')
    expect(expandirVariables('-y', env)).toBe('-y')
  })
})
