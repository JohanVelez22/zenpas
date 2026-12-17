/**
 * Markdown básico propio, sin HTML crudo (seguro frente a inyección):
 * párrafos, títulos, **negrita**, *cursiva*, `código`, bloques ```, listas y enlaces.
 * Los enlaces se abren en el navegador del sistema con window.zenpas.system.openExternal.
 */
import { Fragment, type ReactNode } from 'react'

function abrir(url: string): void {
  if (/^https?:\/\//i.test(url)) void window.zenpas.system.openExternal(url)
}

function Enlace({ href, children }: { href: string; children: ReactNode }): React.JSX.Element {
  return (
    <a
      href={href}
      className="md-enlace"
      onClick={(e) => {
        e.preventDefault()
        abrir(href)
      }}
    >
      {children}
    </a>
  )
}

// `_cursiva_` solo si los guiones bajos no están pegados a letras o cifras (como en CommonMark): así los nombres
// de modelo y las rutas (hf_unsloth_Qwen3-4B…Q4_K_M.gguf) se ven tal cual, sin «comerse» los guiones bajos.
const PATRON_EN_LINEA =
  /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|((?<![\p{L}\p{N}_])_[^_\s][^_]*_(?![\p{L}\p{N}_]))|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s)]+)/gu

function enLinea(texto: string, clave: string): ReactNode[] {
  const nodos: ReactNode[] = []
  let ultimo = 0
  let i = 0
  for (const m of texto.matchAll(PATRON_EN_LINEA)) {
    const ini = m.index ?? 0
    if (ini > ultimo) nodos.push(texto.slice(ultimo, ini))
    const t = m[0]
    const k = `${clave}-${i++}`
    if (m[1]) nodos.push(<code key={k} className="md-codigo">{t.slice(1, -1)}</code>)
    else if (m[2]) nodos.push(<strong key={k}>{enLinea(t.slice(2, -2), k)}</strong>)
    else if (m[3] || m[4]) nodos.push(<em key={k}>{enLinea(t.slice(1, -1), k)}</em>)
    else if (m[5]) {
      const [, txt, url] = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t) ?? []
      nodos.push(
        <Enlace key={k} href={url}>
          {txt}
        </Enlace>
      )
    } else if (m[6]) {
      const url = t.replace(/[.,;:!?]+$/, '')
      nodos.push(
        <Enlace key={k} href={url}>
          {url}
        </Enlace>
      )
      if (url.length < t.length) nodos.push(t.slice(url.length))
    }
    ultimo = ini + t.length
  }
  if (ultimo < texto.length) nodos.push(texto.slice(ultimo))
  return nodos
}

export function Markdown({ texto, enCurso }: { texto: string; enCurso?: boolean }): React.JSX.Element {
  const lineas = texto.replace(/\r\n/g, '\n').split('\n')
  const bloques: ReactNode[] = []
  let i = 0
  let n = 0
  while (i < lineas.length) {
    const l = lineas[i]
    const k = `b${n++}`
    // bloque de código
    const valla = /^\s*```(\w*)/.exec(l)
    if (valla) {
      const codigo: string[] = []
      i++
      while (i < lineas.length && !/^\s*```/.test(lineas[i])) codigo.push(lineas[i++])
      i++
      bloques.push(
        <pre key={k} className="md-bloque" data-lenguaje={valla[1] || undefined}>
          {valla[1] && <span className="md-lenguaje">{valla[1]}</span>}
          <code>{codigo.join('\n')}</code>
        </pre>
      )
      continue
    }
    const titulo = /^(#{1,4})\s+(.*)$/.exec(l)
    if (titulo) {
      bloques.push(
        <p key={k} className={`md-titulo md-t${titulo[1].length}`}>
          {enLinea(titulo[2], k)}
        </p>
      )
      i++
      continue
    }
    // listas
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordenada = /^\s*\d+[.)]/.test(l)
      const items: ReactNode[] = []
      while (i < lineas.length && /^\s*([-*+]|\d+[.)])\s+/.test(lineas[i])) {
        items.push(<li key={i}>{enLinea(lineas[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ''), `${k}-${i}`)}</li>)
        i++
      }
      bloques.push(ordenada ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>)
      continue
    }
    if (!l.trim()) {
      i++
      continue
    }
    // párrafo: une líneas hasta una vacía o un bloque especial
    const parrafo: string[] = []
    while (i < lineas.length && lineas[i].trim() && !/^\s*```|^#{1,4}\s|^\s*([-*+]|\d+[.)])\s+/.test(lineas[i])) parrafo.push(lineas[i++])
    bloques.push(
      <p key={k}>
        {parrafo.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {enLinea(p, `${k}-${j}`)}
          </Fragment>
        ))}
      </p>
    )
  }
  return (
    <div className="md">
      {bloques}
      {enCurso && <span className="cursor-escritura" aria-hidden="true" />}
    </div>
  )
}
