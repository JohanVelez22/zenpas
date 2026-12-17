/**
 * Titulares de Google News (RSS en español latinoamericano) sin abrir el navegador.
 * Es más robusto que pedir al modelo que «busque en la web»: buscar_web solo abre una pestaña
 * y el modelo no ve los resultados. El RSS es público, sin clave, y pesa unos pocos KB.
 */
import { fallo, ok, type Herramienta } from '../herramientas/tipos'

export interface Titular {
  titulo: string
  fuente: string
  fecha?: string
  enlace?: string
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function decodificarXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTIDADES[n.toLowerCase()] ?? m)
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const etiqueta = (bloque: string, nombre: string): string | undefined => {
  const m = new RegExp(`<${nombre}(?:\\s[^>]*)?>([\\s\\S]*?)</${nombre}>`, 'i').exec(bloque)
  return m ? decodificarXml(m[1]!) : undefined
}

/** Extrae los titulares de un RSS de Google News. */
export function parsearRss(xml: string, max = 5): Titular[] {
  const salida: Titular[] = []
  const vistos = new Set<string>()
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const bloque = m[1]!
    let titulo = etiqueta(bloque, 'title') ?? ''
    let fuente = etiqueta(bloque, 'source') ?? ''
    // Google News añade « - Medio» al final del título
    if (fuente && titulo.endsWith(` - ${fuente}`)) titulo = titulo.slice(0, -(fuente.length + 3)).trim()
    else if (!fuente) {
      const corte = titulo.lastIndexOf(' - ')
      if (corte > 20) {
        fuente = titulo.slice(corte + 3).trim()
        titulo = titulo.slice(0, corte).trim()
      }
    }
    if (!titulo || vistos.has(titulo.toLowerCase())) continue
    vistos.add(titulo.toLowerCase())
    salida.push({ titulo, fuente, fecha: etiqueta(bloque, 'pubDate'), enlace: etiqueta(bloque, 'link') })
    if (salida.length >= max) break
  }
  return salida
}

export function urlNoticias(tema: string | undefined, pais: string): string {
  const p = /^[A-Z]{2}$/.test(pais) ? pais : 'CO'
  const sufijo = `hl=es-419&gl=${p}&ceid=${p}:es-419`
  return tema ? `https://news.google.com/rss/search?q=${encodeURIComponent(tema)}&${sufijo}` : `https://news.google.com/rss?${sufijo}`
}

export function crearHerramientaNoticias(fetchFn: typeof fetch = globalThis.fetch): Herramienta {
  return {
    name: 'titulares_noticias',
    description:
      'Obtiene los titulares de noticias más recientes de Google News en español (por defecto de Colombia). Opcionalmente sobre un tema. Devuelve titular y medio; no abre el navegador.',
    parameters: {
      type: 'object',
      properties: {
        tema: { type: 'string', maxLength: 120, description: 'Tema opcional, p. ej. "economía" o "Selección Colombia"' },
        pais: { type: 'string', minLength: 2, maxLength: 2, default: 'CO', description: 'Código de país de dos letras (CO, MX, AR…)' },
        cantidad: { type: 'integer', minimum: 1, maximum: 10, default: 5 }
      }
    },
    risk: 'seguro',
    source: 'integrada',
    timeoutMs: 20_000,
    async run(args, { signal }) {
      const tema = typeof args['tema'] === 'string' && args['tema'].trim() ? args['tema'].trim() : undefined
      const pais = String(args['pais'] ?? 'CO').toUpperCase()
      const cantidad = Math.max(1, Math.min(10, Math.round(Number(args['cantidad'] ?? 5)) || 5))
      let xml: string
      try {
        const r = await fetchFn(urlNoticias(tema, pais), { signal, headers: { accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.5' } })
        if (!r.ok) return fallo(`Google News respondió ${r.status}.`)
        xml = await r.text()
      } catch (e) {
        if (signal.aborted) throw e
        return fallo(`No pude obtener las noticias: ${(e as Error).message}`)
      }
      const titulares = parsearRss(xml, cantidad)
      if (!titulares.length) return fallo(tema ? `No encontré noticias recientes sobre «${tema}».` : 'No encontré titulares ahora mismo.')
      return ok(titulares.map((t, i) => `${i + 1}. ${t.titulo}${t.fuente ? ` (${t.fuente})` : ''}`).join('\n'), titulares)
    }
  }
}
