import { describe, expect, it } from 'vitest'
import { extraerObjetoJson, extraerYtInitialData, primerVideo, videosDeResultados } from '../../../src/main/musica/youtube'

const run = (t: string) => ({ runs: [{ text: t }] })

function video(id: string, titulo: string, extra: Record<string, unknown> = {}) {
  return {
    videoRenderer: {
      videoId: id,
      thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${id}/hq720.jpg`, width: 360, height: 202 }] },
      title: { ...run(titulo), accessibility: { accessibilityData: { label: `${titulo} de Canal` } } },
      longBylineText: run('Canal Oficial'),
      ownerText: run('Canal Oficial'),
      lengthText: { accessibility: { accessibilityData: { label: '4 minutos' } }, simpleText: '4:42' },
      viewCountText: { simpleText: '8.765.432.100 visualizaciones' },
      navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: `/watch?v=${id}`, webPageType: 'WEB_PAGE_TYPE_WATCH' } }, watchEndpoint: { videoId: id } },
      ...extra
    }
  }
}

/** Página de resultados con la estructura real de ytInitialData (recortada) */
function paginaRealista(): string {
  const datos = {
    responseContext: { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'route', value: 'channel.' }] }] },
    estimatedResults: '1234567',
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    { adSlotRenderer: { adSlotMetadata: { slotId: 'x' }, fulfillmentContent: { fulfilledLayout: { inFeedAdLayoutRenderer: { renderingContent: video('AAAAAAAAAAA', 'Anuncio: compra ya') } } } } },
                    { reelShelfRenderer: { title: run('Shorts'), items: [{ reelItemRenderer: { videoId: 'BBBBBBBBBBB' } }, video('CCCCCCCCCCC', 'short en estantería')] } },
                    video('DDDDDDDDDDD', 'Directo 24/7', { lengthText: undefined, badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'EN DIRECTO' } }] }),
                    video('EEEEEEEEEEE', 'Short suelto', { navigationEndpoint: { reelWatchEndpoint: { videoId: 'EEEEEEEEEEE' } } }),
                    video('kJQP7kiw5Fk', 'Luis Fonsi - Despacito ft. Daddy Yankee "Oficial" {}'),
                    video('FFFFFFFFFFF', 'Segundo resultado')
                  ]
                }
              },
              { continuationItemRenderer: { trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN' } }
            ]
          }
        }
      }
    }
  }
  return `<!DOCTYPE html><html lang="es-ES"><head><script nonce="abc">var ytcfg={"x":"};</script>"};</script>
<script nonce="abc">if (window.ytcsi) {window.ytcsi.tick('pdr', null, '');}</script></head><body>
<script nonce="abc">var ytInitialData = ${JSON.stringify(datos)};</script>
<script nonce="abc">var ytInitialPlayerResponse = {"x":1};</script></body></html>`
}

describe('parser de ytInitialData', () => {
  it('extrae objetos JSON respetando cadenas con llaves y comillas escapadas', () => {
    const t = 'x = {"a":"}\\"{","b":{"c":[1,2,{"d":"}"}]}}; resto'
    const j = extraerObjetoJson(t, t.indexOf('{'))
    expect(JSON.parse(j!)).toEqual({ a: '}"{', b: { c: [1, 2, { d: '}' }] } })
    expect(extraerObjetoJson('{"a":', 0)).toBeNull()
  })

  it('encuentra ytInitialData en una página realista', () => {
    const datos = extraerYtInitialData(paginaRealista()) as { estimatedResults: string }
    expect(datos.estimatedResults).toBe('1234567')
  })

  it('acepta la variante window["ytInitialData"]', () => {
    const html = `<script>window["ytInitialData"] = ${JSON.stringify({ contents: [video('kJQP7kiw5Fk', 'Hola')] })};</script>`
    expect(primerVideo(html)?.videoId).toBe('kJQP7kiw5Fk')
  })

  it('ignora anuncios, Shorts y directos y devuelve el primer vídeo normal', () => {
    const v = primerVideo(paginaRealista())
    expect(v).toEqual({ videoId: 'kJQP7kiw5Fk', titulo: 'Luis Fonsi - Despacito ft. Daddy Yankee "Oficial" {}', canal: 'Canal Oficial', duracion: '4:42' })
  })

  it('lista los vídeos en orden', () => {
    const ids = videosDeResultados(extraerYtInitialData(paginaRealista())).map((v) => v.videoId)
    expect(ids).toEqual(['DDDDDDDDDDD', 'kJQP7kiw5Fk', 'FFFFFFFFFFF'])
  })

  it('si solo hay directos devuelve el directo', () => {
    const html = `var ytInitialData = ${JSON.stringify({ c: [video('DDDDDDDDDDD', 'Radio lofi', { lengthText: undefined })] })};`
    expect(primerVideo(html)).toMatchObject({ videoId: 'DDDDDDDDDDD', enDirecto: true })
  })

  it('recurre a la expresión regular si el JSON está roto', () => {
    const html = 'var ytInitialData = {roto; "videoRenderer":{"videoId":"kJQP7kiw5Fk","thumbnail":{},"title":{"runs":[{"text":"Despacito \\u0026 más"}]}}'
    expect(primerVideo(html)).toEqual({ videoId: 'kJQP7kiw5Fk', titulo: 'Despacito & más' })
  })

  it('devuelve null si no hay resultados o ids no válidos', () => {
    expect(primerVideo('<html>consent.youtube.com</html>')).toBeNull()
    expect(primerVideo(`var ytInitialData = ${JSON.stringify({ c: [{ videoRenderer: { videoId: 'malo"', title: run('x') } }] })};`)).toBeNull()
  })
})
