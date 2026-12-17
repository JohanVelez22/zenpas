/** Informe de una ejecución de rutina y el mensaje que se envía al cerebro. */
import type { Routine } from '@shared/types'

export interface ResultadoPaso {
  indice: number
  herramienta: string
  estado: 'ok' | 'error' | 'omitido'
  texto: string
}

export interface InformeRutina {
  rutina: Routine
  resultados: ResultadoPaso[]
  /** frases de los pasos «decir», en orden */
  decir: string[]
  /** instrucciones de los pasos «pedir», en orden */
  pedir: string[]
}

/** Compone el mensaje que recibe el cerebro tras ejecutar una rutina. */
export function componerMensaje(informe: InformeRutina, cierre = 'Resume para el usuario en voz natural y breve, en español, como JARVIS.'): string {
  const { rutina, resultados, decir, pedir } = informe
  const lineas: string[] = [`Ejecuté la rutina «${rutina.name}». Resultados:`]
  if (!resultados.length) lineas.push('(esta rutina no tiene acciones)')
  for (const r of resultados) {
    const etiqueta = r.estado === 'ok' ? 'correcto' : r.estado === 'omitido' ? 'omitido' : 'falló'
    lineas.push(`${r.indice}. ${r.herramienta} (${etiqueta}): ${r.texto}`)
  }
  if (decir.length) {
    lineas.push('', 'Di literalmente, en este orden:')
    for (const d of decir) lineas.push(`«${d}»`)
  }
  if (pedir.length) {
    lineas.push('', 'Instrucciones de la rutina:')
    for (const p of pedir) lineas.push(`- ${p}`)
  }
  if (resultados.some((r) => r.estado !== 'ok'))
    lineas.push('', 'Menciona brevemente lo que no se pudo hacer (si falta una aplicación, di que no está instalada). No lo sustituyas por otra cosa ni hagas acciones nuevas.')
  lineas.push('', cierre)
  return lineas.join('\n')
}

