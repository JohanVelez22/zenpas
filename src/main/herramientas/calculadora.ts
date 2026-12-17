/**
 * Evaluador matemático seguro (sin eval ni Function): analizador sintáctico descendente recursivo.
 *
 * Gramática:
 *   expr   := term (('+'|'-') term)*
 *   term   := unario (('*'|'/'|'%') unario | unario-implícito)*
 *   unario := ('+'|'-') unario | potencia
 *   potencia := postfijo ('^' unario)?        (asociativa por la derecha)
 *   postfijo := primario '!'*
 *   primario := número | constante | función '(' args ')' | '(' expr ')'
 * Admite ×, ÷, **, comas decimales europeas ("3,5" sin espacios), "x" como multiplicación entre números,
 * puntos de miles («1.200.000»), porcentajes («15% de 80000», «80000*15%») y las palabras por, entre, más y menos.
 */

const FUNCIONES: Record<string, { min: number; max: number; fn: (...a: number[]) => number }> = {
  sqrt: { min: 1, max: 1, fn: Math.sqrt },
  raiz: { min: 1, max: 1, fn: Math.sqrt },
  cbrt: { min: 1, max: 1, fn: Math.cbrt },
  abs: { min: 1, max: 1, fn: Math.abs },
  sin: { min: 1, max: 1, fn: Math.sin },
  sen: { min: 1, max: 1, fn: Math.sin },
  cos: { min: 1, max: 1, fn: Math.cos },
  tan: { min: 1, max: 1, fn: Math.tan },
  asin: { min: 1, max: 1, fn: Math.asin },
  acos: { min: 1, max: 1, fn: Math.acos },
  atan: { min: 1, max: 1, fn: Math.atan },
  ln: { min: 1, max: 1, fn: Math.log },
  log: { min: 1, max: 2, fn: (x, b) => (b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b)) },
  log2: { min: 1, max: 1, fn: Math.log2 },
  exp: { min: 1, max: 1, fn: Math.exp },
  round: { min: 1, max: 2, fn: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d },
  redondear: { min: 1, max: 2, fn: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d },
  floor: { min: 1, max: 1, fn: Math.floor },
  ceil: { min: 1, max: 1, fn: Math.ceil },
  min: { min: 1, max: 50, fn: Math.min },
  max: { min: 1, max: 50, fn: Math.max },
  pow: { min: 2, max: 2, fn: Math.pow },
  hypot: { min: 1, max: 50, fn: Math.hypot }
}

const CONSTANTES: Record<string, number> = { pi: Math.PI, π: Math.PI, e: Math.E, tau: Math.PI * 2 }

type Token = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string }

const MAX_LONGITUD = 500
const MAX_PROFUNDIDAD = 60

export class ErrorCalculo extends Error {}

/**
 * Separadores de miles al estilo de Colombia/España: «1.200.000» → 1200000 y «80.000» → 80000.
 * - varios grupos de 3 cifras separados por puntos (o por comas: «1,200,000») son siempre miles;
 * - un solo grupo «d.ddd» es miles si termina en 0 («80.000», «2.500»): un decimal nunca se escribe con
 *   ceros a la derecha, mientras que «1.125» se deja como decimal;
 * - «1.200.000,50» → 1200000.50.
 * Antes, «1.200.000/3» daba 0 en silencio (se leía 1.2 × .000).
 */
/** Marca qué posiciones del texto están dentro de los paréntesis de una función («max(…)»). */
function enLlamada(s: string): boolean[] {
  const marca: boolean[] = new Array(s.length).fill(false)
  const pila: boolean[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '(') {
      const antes = s.slice(0, i).trimEnd()
      pila.push(/[\p{L}_]$/u.test(antes))
    } else if (c === ')') {
      pila.pop()
    }
    marca[i] = pila.some(Boolean)
  }
  return marca
}

function quitarMiles(s: string): string {
  const llamada = enLlamada(s)
  return s
    .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3}){2,}(?:,\d+)?(?![\d.])/g, (m, off: number) => (llamada[off] && m.includes(',') ? m : m.replace(/\./g, '').replace(',', '.')))
    // «1,200,000»: dentro de una función las comas separan argumentos («max(100,200,300)»)
    .replace(/(?<![\d.,])\d{1,3}(?:,\d{3}){2,}(?:\.\d+)?(?![\d,])/g, (m, off: number) => (llamada[off] ? m : m.replace(/,/g, '')))
    .replace(/(?<![\d.,])([1-9]\d{0,2})\.(\d{2}0)(?:,(\d+))?(?![\d.])/g, (_m, a: string, b: string, c?: string) => `${a}${b}${c ? '.' + c : ''}`)
}

function tokenizar(entrada: string): Token[] {
  const s = quitarMiles(entrada)
    // palabras que los modelos pequeños copian de la frase del usuario
    .replace(/%\s*de\b/gi, '%*')
    .replace(/\b(dividido (entre|por)|entre)\b/gi, '/')
    .replace(/\b(multiplicado por|por)\b/gi, '*')
    .replace(/\belevado a\b/gi, '^')
    .replace(/\b(m[aá]s)\b/gi, '+')
    .replace(/\bmenos\b/gi, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\*\*/g, '^')
    // 3,5 → 3.5 (sin espacios), salvo si hay llamadas a funciones: en «max(1,2)» la coma separa argumentos
    .replace(/(\d),(\d)/g, (m, a: string, b: string, off: number, todo: string) => (enLlamada(todo)[off] ? m : `${a}.${b}`))
    .replace(/(\d)\s*x\s*(?=[\d(])/gi, '$1*') // 3 x 4 → 3*4
  const out: Token[] = []
  let i = 0
  while (i < s.length) {
    const c = s[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i))
      if (!m) throw new ErrorCalculo(`Número mal escrito cerca de "${s.slice(i, i + 8)}"`)
      out.push({ t: 'num', v: Number(m[0]) })
      i += m[0].length
      continue
    }
    if (/[\p{L}_π]/u.test(c)) {
      const m = /^[\p{L}_π][\p{L}\p{N}_]*/u.exec(s.slice(i))!
      out.push({ t: 'id', v: m[0].toLowerCase() })
      i += m[0].length
      continue
    }
    if ('+-*/%^()!,;'.includes(c)) {
      out.push({ t: 'op', v: c === ';' ? ',' : c })
      i++
      continue
    }
    throw new ErrorCalculo(`Carácter no permitido: "${c}"`)
  }
  return out
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new ErrorCalculo('El factorial solo admite enteros no negativos.')
  if (n > 170) return Infinity
  let r = 1
  for (let k = 2; k <= n; k++) r *= k
  return r
}

export function calcular(expresion: string): number {
  if (typeof expresion !== 'string' || !expresion.trim()) throw new ErrorCalculo('La expresión está vacía.')
  if (expresion.length > MAX_LONGITUD) throw new ErrorCalculo('La expresión es demasiado larga.')
  const tokens = tokenizar(expresion)
  let pos = 0
  let profundidad = 0
  const ver = (): Token | undefined => tokens[pos]
  const esOp = (v: string): boolean => {
    const t = tokens[pos]
    return t !== undefined && t.t === 'op' && t.v === v
  }
  const esperar = (v: string): void => {
    if (!esOp(v)) throw new ErrorCalculo(`Se esperaba "${v}".`)
    pos++
  }
  const entrar = (): void => {
    if (++profundidad > MAX_PROFUNDIDAD) throw new ErrorCalculo('La expresión está demasiado anidada.')
  }

  const expr = (): number => {
    entrar()
    let v = term()
    while (esOp('+') || esOp('-')) {
      const op = (tokens[pos++] as { v: string }).v
      const d = term()
      v = op === '+' ? v + d : v - d
    }
    profundidad--
    return v
  }
  const empiezaPrimario = (): boolean => {
    const t = ver()
    return t !== undefined && (t.t === 'num' || t.t === 'id' || (t.t === 'op' && t.v === '('))
  }
  const siguienteEmpiezaPrimario = (): boolean => {
    const t = tokens[pos + 1]
    // sin «+»/«-»: «15% + 100» es porcentaje más cien, no el resto de 15 entre +100
    return t !== undefined && (t.t === 'num' || t.t === 'id' || (t.t === 'op' && t.v === '('))
  }
  const term = (): number => {
    let v = unario()
    for (;;) {
      if (esOp('%') && !siguienteEmpiezaPrimario()) {
        // «15%», «15% * 80000», «80000 * 15%»: porcentaje (÷100), no el resto de una división
        pos++
        v /= 100
        continue
      }
      if (esOp('*') || esOp('/') || esOp('%')) {
        const op = (tokens[pos++] as { v: string }).v
        const d = unario()
        if (op === '*') v *= d
        else if (op === '/') {
          if (d === 0) throw new ErrorCalculo('No se puede dividir entre cero.')
          v /= d
        } else {
          if (d === 0) throw new ErrorCalculo('No se puede calcular el resto entre cero.')
          v %= d
        }
      } else if (empiezaPrimario()) {
        v *= unario() // multiplicación implícita: 2pi, 3(4+1)
      } else return v
    }
  }
  const unario = (): number => {
    if (esOp('-')) {
      pos++
      entrar()
      const r = -unario()
      profundidad--
      return r
    }
    if (esOp('+')) {
      pos++
      return unario()
    }
    return potencia()
  }
  const potencia = (): number => {
    const base = postfijo()
    if (esOp('^')) {
      pos++
      entrar()
      const r = Math.pow(base, unario())
      profundidad--
      return r
    }
    return base
  }
  const postfijo = (): number => {
    let v = primario()
    while (esOp('!')) {
      pos++
      v = factorial(v)
    }
    return v
  }
  const primario = (): number => {
    const t = ver()
    if (!t) throw new ErrorCalculo('La expresión está incompleta.')
    if (t.t === 'num') {
      pos++
      return t.v
    }
    if (t.t === 'op' && t.v === '(') {
      pos++
      const v = expr()
      esperar(')')
      return v
    }
    if (t.t === 'id') {
      pos++
      const f = Object.hasOwn(FUNCIONES, t.v) ? FUNCIONES[t.v] : undefined
      if (f) {
        esperar('(')
        const args: number[] = []
        if (!esOp(')')) {
          args.push(expr())
          while (esOp(',')) {
            pos++
            args.push(expr())
          }
        }
        esperar(')')
        if (args.length < f.min || args.length > f.max) throw new ErrorCalculo(`La función ${t.v} recibe ${f.min === f.max ? f.min : `${f.min}-${f.max}`} argumento(s).`)
        return f.fn(...args)
      }
      if (Object.hasOwn(CONSTANTES, t.v)) return CONSTANTES[t.v]!
      throw new ErrorCalculo(`No conozco "${t.v}".`)
    }
    throw new ErrorCalculo(`Símbolo inesperado "${t.v}".`)
  }

  const resultado = expr()
  if (pos < tokens.length) throw new ErrorCalculo(`Sobra algo al final: "${(tokens[pos] as { v: unknown }).v}".`)
  if (Number.isNaN(resultado)) throw new ErrorCalculo('El resultado no es un número (operación no definida).')
  return resultado
}

/** Formatea un resultado en español (coma decimal, sin ruido de coma flotante) */
export function formatearNumero(n: number): string {
  if (!Number.isFinite(n)) return n > 0 ? 'infinito' : '-infinito'
  const redondeado = Number.parseFloat(n.toPrecision(12))
  return redondeado.toLocaleString('es-ES', { maximumFractionDigits: 10, useGrouping: Math.abs(redondeado) >= 10_000 })
}
