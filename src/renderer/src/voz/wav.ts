/**
 * Codificación WAV PCM 16 bits (RIFF little-endian) para enviar audio a la transcripción en la nube.
 */

export const TAM_CABECERA_WAV = 44

/**
 * Convierte muestras Float32 (-1..1) a un archivo WAV mono PCM 16 bits.
 * Los valores fuera de rango se recortan; NaN se convierte en silencio.
 */
export function codificarWav(muestras: Float32Array, frecuencia = 16000): ArrayBuffer {
  if (!Number.isInteger(frecuencia) || frecuencia <= 0) throw new Error(`Frecuencia de muestreo no válida: ${frecuencia}`)
  const canales = 1
  const bytesPorMuestra = 2
  const tamDatos = muestras.length * bytesPorMuestra
  const buffer = new ArrayBuffer(TAM_CABECERA_WAV + tamDatos)
  const vista = new DataView(buffer)
  const escribirTexto = (pos: number, texto: string): void => {
    for (let i = 0; i < texto.length; i++) vista.setUint8(pos + i, texto.charCodeAt(i))
  }

  escribirTexto(0, 'RIFF')
  vista.setUint32(4, 36 + tamDatos, true)
  escribirTexto(8, 'WAVE')
  escribirTexto(12, 'fmt ')
  vista.setUint32(16, 16, true) // tamaño del bloque fmt
  vista.setUint16(20, 1, true) // PCM
  vista.setUint16(22, canales, true)
  vista.setUint32(24, frecuencia, true)
  vista.setUint32(28, frecuencia * canales * bytesPorMuestra, true) // bytes por segundo
  vista.setUint16(32, canales * bytesPorMuestra, true) // alineación de bloque
  vista.setUint16(34, 8 * bytesPorMuestra, true) // bits por muestra
  escribirTexto(36, 'data')
  vista.setUint32(40, tamDatos, true)

  let pos = TAM_CABECERA_WAV
  for (let i = 0; i < muestras.length; i++) {
    let v = muestras[i]!
    if (Number.isNaN(v)) v = 0
    v = Math.max(-1, Math.min(1, v))
    vista.setInt16(pos, v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff), true)
    pos += 2
  }
  return buffer
}
