/**
 * Banco de pruebas REAL de la voz neural (Chrome headless + Playwright, ver ejecutar.mjs).
 * Usa el worker de producción: descarga la voz, sintetiza una frase y devuelve el WAV.
 */
import { ClienteVozNeural } from '@renderer/voz/vozNeural'
import { pulirPcm } from '@renderer/voz/cadenaVoz'
import { parametrosSintesis } from '@renderer/voz/vocesNeurales'
import { codificarWav } from '@renderer/voz/wav'

interface Resultado {
  diagnostico?: Record<string, unknown>
  descarga?: { ok: boolean; error?: string; ms: number }
  sintesis?: { ok: boolean; error?: string; ms?: number; segundos?: number; frecuencia?: number }
  wavBase64?: string
  progreso: number[]
}

declare global {
  interface Window {
    probarVozNeural(voz: string, frase: string, modeloPrueba?: string): Promise<Resultado>
  }
}

const aBase64 = (b: ArrayBuffer): string => {
  let s = ''
  const u = new Uint8Array(b)
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}

window.probarVozNeural = async (voz, frase, modeloPrueba) => {
  const r: Resultado = { progreso: [] }
  const cliente = new ClienteVozNeural({ onCarga: (p) => r.progreso.push(Math.round(p * 1000) / 1000), onVoces: () => {} })
  const prueba = modeloPrueba ? await (await fetch(modeloPrueba)).arrayBuffer() : undefined
  r.diagnostico = await cliente.diagnostico(prueba)
  const t0 = performance.now()
  try {
    await cliente.cargar(voz)
    r.descarga = { ok: true, ms: Math.round(performance.now() - t0) }
  } catch (e) {
    r.descarga = { ok: false, error: (e as Error).message, ms: Math.round(performance.now() - t0) }
    return r
  }
  try {
    const t1 = performance.now()
    const { escalaLongitud } = parametrosSintesis(1.05, 1)
    const { pcm, frecuencia } = await cliente.sintetizar(voz, frase, escalaLongitud)
    const pulido = pulirPcm(pcm, frecuencia)
    r.sintesis = { ok: true, ms: Math.round(performance.now() - t1), segundos: pulido.length / frecuencia, frecuencia }
    r.wavBase64 = aBase64(codificarWav(pulido, frecuencia))
  } catch (e) {
    r.sintesis = { ok: false, error: (e as Error).message }
  }
  return r
}

document.getElementById('salida')!.textContent = 'listo'
