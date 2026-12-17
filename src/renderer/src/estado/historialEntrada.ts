/**
 * Historial de lo escrito en «Escribe a Zenpas», como en una terminal: ↑ trae lo anterior y ↓ vuelve
 * hacia lo más reciente (y al final, a lo que estabas escribiendo). Se guarda entre sesiones.
 */
const CLAVE = 'zenpas:historial-entrada'
const MAX = 50

export class HistorialEntrada {
  private lineas: string[]
  /** posición actual al navegar (lineas.length = no se está navegando) */
  private pos: number
  private borrador = ''

  constructor(private readonly almacen: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null) {
    let guardadas: unknown = []
    try {
      guardadas = JSON.parse(this.almacen?.getItem(CLAVE) ?? '[]')
    } catch {
      /* ilegible: se empieza de cero */
    }
    this.lineas = Array.isArray(guardadas) ? guardadas.filter((x): x is string => typeof x === 'string').slice(-MAX) : []
    this.pos = this.lineas.length
  }

  /** guarda lo enviado (sin repetir el último) y deja de navegar */
  anadir(texto: string): void {
    const t = texto.trim()
    if (t && this.lineas.at(-1) !== t) this.lineas = [...this.lineas, t].slice(-MAX)
    this.pos = this.lineas.length
    this.borrador = ''
    try {
      this.almacen?.setItem(CLAVE, JSON.stringify(this.lineas))
    } catch {
      /* sin espacio: no pasa nada */
    }
  }

  /** ↑: lo anterior (o null si no hay más) */
  anterior(actual: string): string | null {
    if (!this.lineas.length || this.pos === 0) return null
    if (this.pos === this.lineas.length) this.borrador = actual
    this.pos--
    return this.lineas[this.pos]!
  }

  /** ↓: lo siguiente; tras lo más reciente, lo que se estaba escribiendo (o null si no se navega) */
  siguiente(): string | null {
    if (this.pos >= this.lineas.length) return null
    this.pos++
    return this.pos === this.lineas.length ? this.borrador : this.lineas[this.pos]!
  }
}
