/**
 * Iconos PNG de la web del celular (manifest PWA y apple-touch-icon) dibujados por código:
 * un orbe cian sobre fondo oscuro, sin archivos binarios que empaquetar.
 */
import { deflateSync } from 'node:zlib'

const TABLA_CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = TABLA_CRC[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function trozo(tipo: string, datos: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(datos.length)
  const td = Buffer.concat([Buffer.from(tipo, 'ascii'), datos])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

const cache = new Map<number, Buffer>()

/** PNG RGB de tam×tam con el orbe de Zenpas. */
export function iconoPng(tam: number): Buffer {
  const hecho = cache.get(tam)
  if (hecho) return hecho
  const fila = tam * 3 + 1
  const px = Buffer.alloc(fila * tam)
  const c = (tam - 1) / 2
  const fondo = [2, 6, 11]
  const acento = [56, 225, 255]
  for (let y = 0; y < tam; y++) {
    px[y * fila] = 0
    for (let x = 0; x < tam; x++) {
      const d = Math.hypot(x - c, y - c) / (tam / 2) // 0 centro … 1 borde
      const nucleo = Math.exp(-Math.pow(d / 0.28, 2)) // brillo central
      const halo = Math.exp(-Math.pow((d - 0.5) / 0.05, 2)) * 0.9 // anillo
      const aro = Math.exp(-Math.pow((d - 0.66) / 0.012, 2)) * 0.55 // anillo fino exterior
      const glow = Math.exp(-Math.pow(d / 0.62, 2)) * 0.22
      const k = Math.min(1, nucleo + halo + aro + glow)
      const blanco = Math.max(0, nucleo - 0.55) * 1.6
      const o = y * fila + 1 + x * 3
      for (let i = 0; i < 3; i++) px[o + i] = Math.round(Math.min(255, fondo[i]! * (1 - k) + acento[i]! * k + 255 * blanco))
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(tam, 0)
  ihdr.writeUInt32BE(tam, 4)
  ihdr[8] = 8 // profundidad
  ihdr[9] = 2 // RGB
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    trozo('IHDR', ihdr),
    trozo('IDAT', deflateSync(px, { level: 9 })),
    trozo('IEND', Buffer.alloc(0))
  ])
  cache.set(tam, png)
  return png
}
