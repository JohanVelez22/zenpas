import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Ejecutor } from '../../../src/main/herramientas/powershell'
import { crearHerramientasMusica } from '../../../src/main/musica/herramientas'
import { crearReproductorMusica, spotifyEstaSonando } from '../../../src/main/musica/musica'
import { ajustesFalsos, carpetaTemporal, entornoFalso } from '../herramientas/ayudas'

vi.mock('electron', () => ({}))

const HTML = `<script>var ytInitialData = ${JSON.stringify({
  contents: [{ videoRenderer: { videoId: 'kJQP7kiw5Fk', title: { runs: [{ text: 'Despacito' }] }, ownerText: { runs: [{ text: 'Luis Fonsi' }] }, lengthText: { simpleText: '4:42' } } }]
})};</script>`

function fetchFalso(html: string, status = 200) {
  const llamadas: { url: string; init?: RequestInit }[] = []
  const fn = (async (url: string, init?: RequestInit) => {
    llamadas.push({ url, init })
    return new Response(html, { status })
  }) as unknown as typeof fetch
  return { fn, llamadas }
}

const ctx = () => ({ signal: new AbortController().signal, conversationId: 'c' })

describe('reproducir_musica', () => {
  it('YouTube: busca con Accept-Language es y abre el primer vídeo', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const f = fetchFalso(HTML)
    const entorno = entornoFalso(dir, { fetch: f.fn })
    const [h] = crearHerramientasMusica({ entorno, settings: ajustesFalsos(dir) })
    const r = await h!.run({ consulta: 'despacito' }, ctx())
    expect(r.ok).toBe(true)
    expect(r.content).toBe('Reproduciendo «Despacito» de Luis Fonsi en YouTube.')
    expect(entorno.externos).toEqual(['https://www.youtube.com/watch?v=kJQP7kiw5Fk'])
    expect(f.llamadas[0]!.url).toContain('search_query=despacito')
    expect((f.llamadas[0]!.init!.headers as Record<string, string>)['Accept-Language']).toMatch(/^es/)
    expect(r.data).toMatchObject({ titulo: 'Despacito', servicio: 'youtube' })
  })

  it('YouTube Music usa music.youtube.com y se recuerda como último servicio', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const entorno = entornoFalso(dir, { fetch: fetchFalso(HTML).fn })
    const rep = crearReproductorMusica(entorno, dir)
    const r = await rep.reproducir('despacito', 'youtube_music')
    expect(r.url).toBe('https://music.youtube.com/watch?v=kJQP7kiw5Fk')
    expect(JSON.parse(readFileSync(join(dir, 'musica.json'), 'utf8'))).toMatchObject({ ultimoServicio: 'youtube_music' })
    // sin servicio: el de los ajustes (aquí YouTube Music), no el último que se pidió por nombre
    const otro = crearReproductorMusica(entorno, dir, () => 'youtube_music')
    expect(otro.ultimoServicio()).toBe('youtube_music')
    expect((await otro.reproducir('despacito')).url).toBe('https://music.youtube.com/watch?v=kJQP7kiw5Fk')
    // en automático y fuera de Windows: YouTube
    expect((await crearReproductorMusica(entorno, dir).reproducir('despacito')).url).toBe('https://www.youtube.com/watch?v=kJQP7kiw5Fk')
  })

  it('en automático usa Spotify si está instalado y YouTube solo cuando se pide', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const scripts: string[] = []
    const ejecutor: Ejecutor = async (_a, args) => {
      scripts.push(args.join(' '))
      return { stdout: 'ZENPAS:{"estado":"ok","tituloAntes":"Spotify Premium","tituloDespues":"Shakira - Acróstico"}', stderr: '', code: 0 }
    }
    const entorno = entornoFalso(dir, { plataforma: 'win32', ejecutor, fetch: fetchFalso(HTML).fn })
    const rep = crearReproductorMusica(entorno, dir)
    const r = await rep.reproducir('acróstico')
    expect(r.servicio).toBe('spotify')
    expect(r.reproduciendo).toBe(true)
    const yt = await rep.reproducir('despacito', 'youtube')
    expect(yt.url).toBe('https://www.youtube.com/watch?v=kJQP7kiw5Fk')
    // la siguiente sin servicio vuelve a Spotify
    expect((await rep.reproducir('otra')).servicio).toBe('spotify')
  })

  it('en automático, sin la app de Spotify pasa a YouTube (no a Spotify Web)', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const ejecutor: Ejecutor = async () => ({ stdout: 'ZENPAS:{"estado":"no_instalada"}', stderr: '', code: 0 })
    const entorno = entornoFalso(dir, { plataforma: 'win32', ejecutor, fetch: fetchFalso(HTML).fn })
    const r = await crearReproductorMusica(entorno, dir).reproducir('despacito')
    expect(r.servicio).toBe('youtube')
    expect(entorno.externos).toEqual(['https://www.youtube.com/watch?v=kJQP7kiw5Fk'])
  })

  it('si la red falla abre la página de resultados', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const entorno = entornoFalso(dir)
    const r = await crearReproductorMusica(entorno, dir).reproducir('canción rara', 'youtube')
    expect(r.ok).toBe(true)
    expect(r.reproduciendo).toBe(false)
    expect(entorno.externos[0]).toMatch(/^https:\/\/www\.youtube\.com\/results\?search_query=canci%C3%B3n%20rara/)
  })

  it('Spotify instalado: abre la búsqueda, pulsa reproducir con UI Automation, verifica y lo minimiza', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const scripts: string[] = []
    let titulos = 0
    const ejecutor: Ejecutor = async (_a, args) => {
      const s = Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le')
      scripts.push(s)
      if (s.includes('UIAutomationClient')) return { stdout: 'OK|Reproducir Tití Me Preguntó de Bad Bunny', stderr: '', code: 0 }
      if (s.includes('ShowWindowAsync')) return { stdout: 'OK', stderr: '', code: 0 }
      if (s.includes('spotify:search:')) return { stdout: 'ZENPAS:{"estado":"ok","tituloAntes":"Spotify Premium","tituloDespues":"Spotify Premium"}', stderr: '', code: 0 }
      // el título cambia un momento después de pulsar reproducir
      titulos++
      return { stdout: titulos < 3 ? 'Spotify Premium' : 'Bad Bunny - Tití Me Preguntó', stderr: '', code: 0 }
    }
    const entorno = entornoFalso(dir, { plataforma: 'win32', ejecutor })
    const r = await crearReproductorMusica(entorno, dir).reproducir("tití me preguntó'; calc", 'spotify')
    expect(r).toMatchObject({ ok: true, reproduciendo: true, titulo: 'Bad Bunny - Tití Me Preguntó' })
    const busqueda = scripts.find((s) => s.includes('spotify:search:'))!
    // sin la consulta en el enlace (Spotify la enseñaba con «+»): se pega con espacios reales
    expect(busqueda).toContain("'spotify:search:'")
    // sin teclas: la consulta se escribe en el cuadro con UI Automation
    expect(busqueda).not.toContain("Zp-PegarTexto 'tit")
    // la consulta llega al script de accesibilidad solo como literales escapados
    const uia = scripts.find((s) => s.includes('UIAutomationClient'))!
    expect(uia).toContain("$palabras = @('titi', 'me', 'pregunto', 'calc')")
    expect(uia).toContain("$consulta = 'tití me preguntó''; calc'")
    expect(scripts.at(-1)).toContain('ShowWindowAsync')
  })

  it('si Spotify ya suena lo pedido no repite la secuencia (el Enter lo pausaría)', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    let llamadas = 0
    const ejecutor: Ejecutor = async () => {
      llamadas++
      return { stdout: 'AC/DC - Back In Black\r\n', stderr: '', code: 0 }
    }
    const r = await crearReproductorMusica(entornoFalso(dir, { plataforma: 'win32', ejecutor }), dir).reproducir('Back in Black AC/DC', 'spotify')
    expect(r).toMatchObject({ ok: true, reproduciendo: true, titulo: 'AC/DC - Back In Black' })
    expect(llamadas).toBe(1)
  })

  it('Spotify sin confirmar reproducción lo indica como mejor esfuerzo', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const ejecutor: Ejecutor = async (_a, args) => {
      const s = Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le')
      if (s.includes('UIAutomationClient')) return { stdout: 'NO_BOTON|3', stderr: '', code: 0 }
      if (s.includes('spotify:search:')) return { stdout: 'ZENPAS:{"estado":"ok","tituloAntes":"Spotify Free","tituloDespues":"Spotify Free"}', stderr: '', code: 0 }
      return { stdout: 'Spotify Free', stderr: '', code: 0 }
    }
    const r = await crearReproductorMusica(entornoFalso(dir, { plataforma: 'win32', ejecutor }), dir).reproducir('x', 'spotify')
    expect(r.reproduciendo).toBe(false)
    // el mensaje le habla al usuario (antes decía «Dile que pulse…» y el asistente lo repetía tal cual)
    expect(r.mensaje).toMatch(/Pulsa reproducir/)
    expect(r.mensaje).not.toMatch(/Dile/)
  })

  it('Spotify no instalado abre open.spotify.com', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const ejecutor: Ejecutor = async () => ({ stdout: 'ZENPAS:{"estado":"no_instalada"}', stderr: '', code: 0 })
    const entorno = entornoFalso(dir, { plataforma: 'win32', ejecutor })
    await crearReproductorMusica(entorno, dir).reproducir('rosalía', 'spotify')
    expect(entorno.externos).toEqual(['https://open.spotify.com/search/rosal%C3%ADa'])
  })

  it('compara la consulta con el título de la ventana', async () => {
    const { tituloCoincide } = await import('../../../src/main/musica/musica')
    expect(tituloCoincide('Back in Black AC/DC', 'AC/DC - Back In Black')).toBe(true)
    expect(tituloCoincide('Despacito', 'Luis Fonsi - Despacito')).toBe(true)
    expect(tituloCoincide('Back in Black AC/DC', 'AC/DC - Thunderstruck')).toBe(false)
    expect(tituloCoincide('Despacito', 'Spotify Premium')).toBe(false)
  })

  it('detecta si Spotify empezó a sonar', () => {
    expect(spotifyEstaSonando('Spotify Premium', 'Artista - Canción')).toBe(true)
    expect(spotifyEstaSonando('Spotify', 'Spotify Premium')).toBe(false)
    expect(spotifyEstaSonando('A - B', 'A - B')).toBe(false)
    expect(spotifyEstaSonando('A - B', 'C - D')).toBe(true)
  })

  it('consulta vacía falla', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const r = await crearReproductorMusica(entornoFalso(dir), dir).reproducir('   ')
    expect(r.ok).toBe(false)
  })
})

describe('planSpotify', () => {
  it('abre la búsqueda vacía sin pulsar teclas (en Spotify 1.3.13 no llegan al cuadro)', async () => {
    const { planSpotify } = await import('../../../src/main/musica/musica')
    const plan = planSpotify('  Iron Man Black Sabbath ')
    expect(plan.uri).toBe('spotify:search:')
    expect(plan.pasos.every((p) => p.tipo === 'esperar')).toBe(true)
  })
  it('«algo de Shakira» busca al artista, no la frase', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const scripts: string[] = []
    const ejecutor: Ejecutor = async (_a, args) => {
      scripts.push(Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le'))
      return { stdout: 'ZENPAS:{"estado":"ok","tituloAntes":"Spotify","tituloDespues":"Spotify"}', stderr: '', code: 0 }
    }
    await crearReproductorMusica(entornoFalso(dir, { plataforma: 'win32', ejecutor }), dir).reproducir('algo de Shakira', 'spotify')
    expect(scripts.find((s) => s.includes('UIAutomationClient'))).toContain("$consulta = 'Shakira'")
  })
})

describe('Spotify con el id de la canción', () => {
  it('con un id conocido abre spotify:track sin teclas, sin internet, y deja Spotify minimizado', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const scripts: string[] = []
    const ejecutor: Ejecutor = async (_a, args) => {
      const s = Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le')
      scripts.push(s)
      if (s.includes('ShowWindowAsync')) return { stdout: 'OK', stderr: '', code: 0 }
      if (s.includes('MainWindowTitle') && !s.includes('spotify:')) return { stdout: 'Spotify Premium', stderr: '', code: 0 }
      return { stdout: 'ZENPAS:{"estado":"ok","tituloAntes":"Spotify Premium","tituloDespues":"AC/DC - Back In Black"}', stderr: '', code: 0 }
    }
    const f = vi.fn()
    const entorno = { ...entornoFalso(dir, { plataforma: 'win32', ejecutor }), fetch: f as unknown as typeof fetch }
    const r = await crearReproductorMusica(entorno, dir).reproducir('Back in Black AC/DC', 'spotify')
    expect(r).toMatchObject({ ok: true, reproduciendo: true, titulo: 'AC/DC - Back In Black' })
    expect(scripts.find((s) => s.includes('spotify:track:'))).toContain('spotify:track:08mG3Y1vljYA6bvDt4Wqkj')
    expect(scripts.some((s) => s.includes('UIAutomationClient'))).toBe(false)
    expect(scripts.at(-1)).toContain('ShowWindowAsync')
    expect(f).not.toHaveBeenCalled()
  })
  it('con otra canción sonando, pausa antes de abrir el id y no da por buena la primera del álbum', async () => {
    const dir = carpetaTemporal('zenpas-musica-')
    const scripts: string[] = []
    const ejecutor: Ejecutor = async (_a, args) => {
      const s = Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le')
      scripts.push(s)
      if (s.includes('ShowWindowAsync')) return { stdout: 'OK', stderr: '', code: 0 }
      if (s.includes('TryPauseAsync')) return { stdout: 'OK|Spotify.exe|pausa', stderr: '', code: 0 }
      if (s.includes('UIAutomationClient')) return { stdout: 'OK|Reproducir Back in Black de AC/DC', stderr: '', code: 0 }
      // tras pausar, ni el id ni la búsqueda ponen la canción pedida: suena la primera del álbum
      if (s.includes('spotify:track:') || s.includes('spotify:search:'))
        return { stdout: 'ZENPAS:{"estado":"ok","tituloAntes":"Spotify Premium","tituloDespues":"AC/DC - Hells Bells"}', stderr: '', code: 0 }
      if (s.includes('MainWindowTitle')) return { stdout: scripts.some((x) => x.includes('TryPauseAsync')) ? 'AC/DC - Hells Bells' : 'AC/DC - Thunderstruck', stderr: '', code: 0 }
      return { stdout: '', stderr: '', code: 0 }
    }
    const entorno = { ...entornoFalso(dir, { plataforma: 'win32', ejecutor }), fetch: vi.fn() as unknown as typeof fetch }
    const r = await crearReproductorMusica(entorno, dir).reproducir('Back in Black AC/DC', 'spotify')
    const iPausa = scripts.findIndex((s) => s.includes('TryPauseAsync'))
    const iId = scripts.findIndex((s) => s.includes('spotify:track:'))
    expect(iPausa).toBeGreaterThan(-1)
    expect(iPausa).toBeLessThan(iId)
    expect(r.reproduciendo).toBe(false)
    expect(r.mensaje).toContain('NO está sonando')
  })
  it('Back in Black (modo Iron Man) usa su id fijo', async () => {
    const { buscarPistaSpotify } = await import('../../../src/main/musica/idSpotify')
    expect(await buscarPistaSpotify(vi.fn() as unknown as typeof fetch, 'Back in Black AC/DC')).toEqual({ id: '08mG3Y1vljYA6bvDt4Wqkj' })
  })
})
