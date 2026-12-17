/**
 * Corrige «lunes 16» cuando el lunes que viene es el 14 (caso real en el PC de Johan: el modelo pequeño
 * escribió en Word «Lunes 16 de diciembre» al dictarle «reunión el lunes a las 9»). Manda el día de la
 * semana: se cambia el número (y el mes, si lo lleva) por el de ese día en las dos próximas semanas.
 */
const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

const sinTilde = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const RE = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(,?\s+)(\d{1,2})\b(\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre))?/gi

export function corregirFechas(texto: string, ahora: Date): string {
  const hoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate())
  return texto.replace(RE, (todo, dia: string, sep: string, num: string, conMes: string | undefined, mes: string | undefined) => {
    const dow = DIAS.indexOf(sinTilde(dia))
    if (dow < 0) return todo
    const candidatos: Date[] = []
    for (let i = 0; i < 14; i++) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + i)
      if (d.getDay() === dow) candidatos.push(d)
    }
    const n = Number(num)
    const mesPedido = mes ? MESES.indexOf(sinTilde(mes) === 'setiembre' ? 'septiembre' : sinTilde(mes)) : -1
    if (candidatos.some((d) => d.getDate() === n && (mesPedido < 0 || d.getMonth() === mesPedido))) return todo
    // la fecha escrita ya cae en ese día de la semana (este mes, el siguiente o el que diga): está bien
    const meses = mesPedido >= 0 ? [mesPedido] : [hoy.getMonth(), hoy.getMonth() + 1]
    for (const m of meses) {
      const anio = hoy.getFullYear() + (m < hoy.getMonth() ? 1 : 0)
      const d = new Date(anio, m, n)
      if (d.getDate() === n && d.getDay() === dow) return todo
    }
    // otra fecha lejana bien escrita (p. ej. «lunes 2 de marzo»): no se toca
    if (mesPedido >= 0 && mesPedido !== hoy.getMonth() && mesPedido !== (hoy.getMonth() + 1) % 12) return todo
    const bueno = candidatos[0]!
    const mesTexto = conMes ? conMes.replace(mes!, ajustarMayus(MESES[bueno.getMonth()]!, mes!)) : ''
    return `${dia}${sep}${bueno.getDate()}${mesTexto}`
  })
}

const ajustarMayus = (nuevo: string, modelo: string): string => (/^[A-ZÁÉÍÓÚ]/.test(modelo) ? nuevo[0]!.toUpperCase() + nuevo.slice(1) : nuevo)
