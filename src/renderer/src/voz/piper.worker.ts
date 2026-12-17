/**
 * Web Worker de voz neural (Piper), 100 % local tras la primera descarga.
 *
 *  texto → fonemas (espeak-ng en WASM, el fonemizador de piper) → ids → modelo VITS (ONNX
 *  Runtime Web, backend WASM) → PCM Float32 a 22 050 Hz (según el modelo).
 *
 * No usamos la API de alto nivel de @mintplex-labs/piper-tts-web porque su TtsSession es un
 * singleton que no cambia de modelo, fija el length_scale (no hay control de velocidad), no
 * admite multi-locutor y descarga el runtime de ONNX desde cdnjs (bloqueado por la CSP). Sí
 * reutilizamos su fonemizador compilado (piper_phonemize).
 */
import * as ort from 'onnxruntime-web/wasm'
import urlWasmOrt from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { abrirAlmacen, descargar, ProgresoCombinado, type Almacen } from './almacenModelos'
import { MENSAJE_CANCELADO, type PeticionPiper, type RespuestaPiper } from './mensajesPiper'
import { RECURSOS_FONEMIZADOR, type ArchivosModelo } from './vocesNeurales'

/* ───────────── tipos ───────────── */

interface ConfigPiper {
  audio?: { sample_rate?: number }
  espeak?: { voice?: string }
  inference?: { noise_scale?: number; length_scale?: number; noise_w?: number }
  num_speakers?: number
  phoneme_type?: string
}

interface ModuloFonemizador {
  callMain(args: string[]): number
}
type CrearFonemizador = (modulo: Record<string, unknown>) => Promise<ModuloFonemizador>

interface Sesion {
  modelo: string
  sesion: ort.InferenceSession
  config: ConfigPiper
}

const ambito = self as unknown as {
  postMessage(m: RespuestaPiper, transferir?: Transferable[]): void
  onmessage: ((e: MessageEvent<PeticionPiper>) => void) | null
}

const enviar = (m: RespuestaPiper, transferir?: Transferable[]): void => ambito.postMessage(m, transferir)
const mensaje = (e: unknown): string => (e as Error)?.message || String(e)

/* ───────────── almacenamiento y descargas ───────────── */

let almacenP: Promise<Almacen> | null = null
const almacen = (): Promise<Almacen> => (almacenP ??= abrirAlmacen())

/** descargas en curso por nombre de archivo (evita bajar dos veces lo mismo) */
const enCurso = new Map<string, Promise<ArrayBuffer>>()

async function obtenerArchivo(
  nombre: string,
  urls: readonly string[],
  bytesAprox: number,
  progreso: ProgresoCombinado | null
): Promise<ArrayBuffer> {
  progreso?.registrar(nombre, bytesAprox)
  const a = await almacen()
  const guardado = await a.leer(nombre)
  if (guardado && guardado.byteLength > 0) {
    progreso?.actualizar(nombre, guardado.byteLength, guardado.byteLength)
    return guardado
  }
  let p = enCurso.get(nombre)
  if (!p) {
    p = descargar(urls, {
      bytesAprox,
      onProgreso: (r, t) => progreso?.actualizar(nombre, r, t)
    }).then(async (datos) => {
      try {
        await a.escribir(nombre, datos)
      } catch (e) {
        // sin espacio o sin permiso: se usa igualmente, pero habrá que volver a descargar
        console.warn(`[zenpas/voz] No se pudo guardar ${nombre}:`, e)
      }
      return datos
    })
    enCurso.set(nombre, p)
    void p.finally(() => enCurso.delete(nombre)).catch(() => undefined)
  }
  const datos = await p
  progreso?.completar(nombre)
  return datos
}

function leerConfig(datos: ArrayBuffer, modelo: string): ConfigPiper {
  try {
    const c = JSON.parse(new TextDecoder().decode(datos)) as ConfigPiper
    if (!c?.audio?.sample_rate) throw new Error('falta audio.sample_rate')
    return c
  } catch (e) {
    throw new Error(`La configuración de la voz ${modelo} no es válida (${mensaje(e)}).`)
  }
}

/** Asegura que todo lo necesario para una voz está guardado. Devuelve el modelo y su config. */
async function asegurarRecursos(
  archivos: ArchivosModelo,
  onProgreso: (p: number) => void
): Promise<{ onnx: ArrayBuffer; config: ConfigPiper; wasm: ArrayBuffer; datos: ArrayBuffer }> {
  const progreso = new ProgresoCombinado(onProgreso)
  const { wasm: rw, datos: rd } = RECURSOS_FONEMIZADOR
  // registrar todo antes de empezar para que el progreso no retroceda
  progreso.registrar(archivos.onnx.nombre, archivos.onnx.bytesAprox)
  progreso.registrar(archivos.config.nombre, 5_000)
  progreso.registrar(rw.nombre, 800_000)
  progreso.registrar(rd.nombre, rd.bytesAprox)
  try {
    const resultados = await Promise.allSettled([
      obtenerArchivo(archivos.onnx.nombre, archivos.onnx.urls, archivos.onnx.bytesAprox, progreso),
      obtenerArchivo(archivos.config.nombre, archivos.config.urls, 5_000, progreso),
      obtenerArchivo(rw.nombre, rw.urls, 800_000, progreso),
      obtenerArchivo(rd.nombre, rd.urls, rd.bytesAprox, progreso)
    ])
    // un único mensaje con todos los motivos distintos (p. ej. dos dominios bloqueados)
    const fallos = [
      ...new Set(resultados.flatMap((x) => (x.status === 'rejected' ? mensaje(x.reason).split('; ') : [])))
    ]
    if (fallos.length) throw new Error(fallos.join('; '))
    const [onnx, config, wasm, datos] = resultados.map((x) => (x as PromiseFulfilledResult<ArrayBuffer>).value) as [
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer
    ]
    if (onnx.byteLength < 1_000_000) {
      await (await almacen()).borrar(archivos.onnx.nombre).catch(() => undefined)
      throw new Error('el archivo del modelo está incompleto o dañado')
    }
    return { onnx, config: leerConfig(config, archivos.modelo), wasm, datos }
  } catch (e) {
    throw new Error(`No se pudo descargar la voz ${archivos.modelo}: ${mensaje(e)}`)
  }
}

async function listarModelos(): Promise<string[]> {
  const nombres = new Set(await (await almacen()).listar())
  return [...nombres]
    .filter((n) => n.endsWith('.onnx') && nombres.has(`${n}.json`))
    .map((n) => n.slice(0, -'.onnx'.length))
}

/* ───────────── ONNX Runtime ───────────── */

let ortListo: Promise<void> | null = null

/** Lee un recurso local del paquete (fetch; XHR como alternativa para file:// en Electron). */
async function leerLocal(url: string): Promise<ArrayBuffer> {
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(String(r.status))
    return await r.arrayBuffer()
  } catch (e) {
    return await new Promise<ArrayBuffer>((ok, mal) => {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', url)
      xhr.responseType = 'arraybuffer'
      xhr.onload = () =>
        xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300) ? ok(xhr.response as ArrayBuffer) : mal(e)
      xhr.onerror = () => mal(e)
      xhr.send()
    })
  }
}

function iniciarOrt(): Promise<void> {
  ortListo ??= (async () => {
    // el binario va empaquetado con la app (sin CDN): funciona sin internet
    ort.env.wasm.wasmBinary = await leerLocal(urlWasmOrt)
    // multihilo solo con aislamiento de origen (SharedArrayBuffer); si no, 1 hilo
    const aislado = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
    ort.env.wasm.numThreads = aislado ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1
    ort.env.wasm.proxy = false
    ort.env.logLevel = 'error'
  })().catch((e) => {
    ortListo = null
    throw new Error(`No se pudo iniciar el motor ONNX: ${mensaje(e)}`)
  })
  return ortListo
}

/* ───────────── fonemizador (espeak-ng) ───────────── */

// El paquete no exporta su fonemizador; lo importamos por ruta (con comodín por si cambia el hash).
const modulosFonemizador = import.meta.glob<{ createPiperPhonemize: CrearFonemizador }>([
  '../../../../node_modules/@mintplex-labs/piper-tts-web/dist/piper-*.js',
  '!../../../../node_modules/@mintplex-labs/piper-tts-web/dist/piper-tts-web.js'
])

let crearFonemizadorP: Promise<CrearFonemizador> | null = null
let wasmFonemizador: { binario: ArrayBuffer; compilado: Promise<WebAssembly.Module> } | null = null

function cargarCrearFonemizador(): Promise<CrearFonemizador> {
  crearFonemizadorP ??= (async () => {
    const cargadores = Object.values(modulosFonemizador)
    if (!cargadores.length) throw new Error('No se encontró el fonemizador de Piper en el paquete.')
    const m = await cargadores[0]!()
    if (typeof m.createPiperPhonemize !== 'function') throw new Error('El fonemizador de Piper no es válido.')
    return m.createPiperPhonemize
  })().catch((e) => {
    crearFonemizadorP = null
    throw e
  })
  return crearFonemizadorP
}

/**
 * Convierte texto en ids de fonemas. Se crea un módulo nuevo por llamada (como hace
 * piper-tts-web): `main` de piper_phonemize reserva pila y reinicia espeak en cada
 * invocación, así que reutilizar el módulo acabaría desbordándolo. Es barato: el WASM ya
 * está compilado y los datos de espeak se montan sin copiarlos.
 */
async function fonemizar(texto: string, vozEspeak: string, wasm: ArrayBuffer, datos: ArrayBuffer): Promise<number[]> {
  const crear = await cargarCrearFonemizador()
  if (!wasmFonemizador || wasmFonemizador.binario !== wasm)
    wasmFonemizador = { binario: wasm, compilado: WebAssembly.compile(wasm) }
  const compilado = await wasmFonemizador.compilado
  const salida: string[] = []
  const errores: string[] = []
  let falloInstancia: unknown = null
  const modulo = await conTiempo(
    crear({
      print: (l: string) => salida.push(l),
      printErr: (l: string) => errores.push(l),
      noInitialRun: true,
      locateFile: (u: string) => u,
      getPreloadedPackage: () => datos,
      instantiateWasm: (
        imports: WebAssembly.Imports,
        recibir: (i: WebAssembly.Instance, m: WebAssembly.Module) => void
      ): Record<string, never> => {
        WebAssembly.instantiate(compilado, imports)
          .then((inst) => recibir(inst, compilado))
          .catch((e) => (falloInstancia = e))
        return {}
      }
    }),
    15_000,
    () => `el fonemizador no arrancó${falloInstancia ? ` (${mensaje(falloInstancia)})` : ''}`
  )
  modulo.callMain(['-l', vozEspeak, '--input', JSON.stringify([{ text: texto }]), '--espeak_data', '/espeak-ng-data'])
  const ids: number[] = []
  for (const linea of salida) {
    try {
      const r = JSON.parse(linea) as { phoneme_ids?: number[] }
      if (Array.isArray(r.phoneme_ids)) ids.push(...r.phoneme_ids)
    } catch {
      /* línea informativa */
    }
  }
  if (!ids.length && errores.length) throw new Error(`Error del fonemizador: ${errores.join(' ')}`)
  return ids
}

function conTiempo<T>(p: Promise<T>, ms: number, motivo: () => string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p,
    new Promise<never>((_, mal) => {
      t = setTimeout(() => mal(new Error(motivo())), ms)
    })
  ]).finally(() => clearTimeout(t))
}

/* ───────────── sesión del modelo ───────────── */

let sesion: Sesion | null = null
let recursosSesion: { wasm: ArrayBuffer; datos: ArrayBuffer } | null = null

async function asegurarSesion(archivos: ArchivosModelo, onProgreso: (p: number) => void): Promise<Sesion> {
  if (sesion?.modelo === archivos.modelo && recursosSesion) return sesion
  const [r] = await Promise.all([asegurarRecursos(archivos, onProgreso), iniciarOrt()])
  let nueva: ort.InferenceSession
  try {
    nueva = await ort.InferenceSession.create(new Uint8Array(r.onnx), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    })
  } catch (e) {
    throw new Error(`No se pudo abrir el modelo ${archivos.modelo}: ${mensaje(e)}`)
  }
  const anterior = sesion
  sesion = { modelo: archivos.modelo, sesion: nueva, config: r.config }
  recursosSesion = { wasm: r.wasm, datos: r.datos }
  await anterior?.sesion.release().catch(() => undefined)
  return sesion
}

async function liberarSesion(modelo?: string): Promise<void> {
  if (!sesion || (modelo && sesion.modelo !== modelo)) return
  const s = sesion
  sesion = null
  recursosSesion = null
  await s.sesion.release().catch(() => undefined)
}

async function sintetizar(
  archivos: ArchivosModelo,
  texto: string,
  escalaLongitud: number,
  locutor: number | undefined,
  onProgreso: (p: number) => void
): Promise<{ pcm: Float32Array; frecuencia: number }> {
  const s = await asegurarSesion(archivos, onProgreso)
  const { wasm, datos } = recursosSesion!
  const frecuencia = s.config.audio?.sample_rate ?? 22050
  const ids = await fonemizar(texto, s.config.espeak?.voice || 'es', wasm, datos)
  if (ids.length < 3) return { pcm: new Float32Array(0), frecuencia }

  const inf = s.config.inference ?? {}
  const escala = Math.min(2.5, Math.max(0.4, (inf.length_scale ?? 1) * escalaLongitud))
  const tensores: Record<string, ort.Tensor> = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, (x) => BigInt(x)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, escala, inf.noise_w ?? 0.8]), [3])
  }
  if (s.sesion.inputNames.includes('sid')) {
    const max = Math.max(1, s.config.num_speakers ?? 1) - 1
    const sid = Math.min(max, Math.max(0, Math.round(locutor ?? 0)))
    tensores['sid'] = new ort.Tensor('int64', BigInt64Array.from([BigInt(sid)]), [1])
  }
  const resultado = await s.sesion.run(tensores)
  for (const t of Object.values(tensores)) t.dispose()
  const salida = resultado['output'] ?? resultado[s.sesion.outputNames[0]!]
  if (!salida) throw new Error('El modelo no devolvió audio.')
  // copia propia (transferible) y liberar la memoria del runtime
  const pcm = new Float32Array(salida.data as Float32Array)
  for (const t of Object.values(resultado)) t.dispose()
  return { pcm, frecuencia }
}

/* ───────────── cola y mensajes ───────────── */

/** cola única para cargar/sintetizar/borrar: la sesión ONNX no admite llamadas simultáneas */
let cola: Promise<unknown> = Promise.resolve()
let generacionCancelar = 0

function enCola<T>(tarea: () => Promise<T>): Promise<T> {
  const p = cola.then(tarea, tarea)
  cola = p.catch(() => undefined)
  return p
}

function progresoDe(id: number): (p: number) => void {
  let ultimo = -1
  let ultimoEnvio = 0
  return (p) => {
    const ahora = Date.now()
    if (p >= 1 || (p - ultimo >= 0.005 && ahora - ultimoEnvio > 100)) {
      ultimo = p
      ultimoEnvio = ahora
      enviar({ tipo: 'progreso', id, progreso: Math.min(1, Math.max(0, p)) })
    }
  }
}

async function atender(m: PeticionPiper): Promise<void> {
  switch (m.tipo) {
    case 'cancelar':
      generacionCancelar++
      return
    case 'listar':
      enviar({ tipo: 'ok', id: m.id, modelos: await listarModelos() })
      return
    case 'descargar':
      await asegurarRecursos(m.archivos, progresoDe(m.id))
      enviar({ tipo: 'ok', id: m.id, modelos: await listarModelos() })
      return
    case 'cargar':
      await enCola(() => asegurarSesion(m.archivos, progresoDe(m.id)))
      enviar({ tipo: 'ok', id: m.id, modelos: await listarModelos() })
      return
    case 'borrar':
      await enCola(async () => {
        await liberarSesion(m.modelo)
        const a = await almacen()
        await a.borrar(`${m.modelo}.onnx`)
        await a.borrar(`${m.modelo}.onnx.json`)
      })
      enviar({ tipo: 'ok', id: m.id, modelos: await listarModelos() })
      return
    case 'sintetizar': {
      const gen = generacionCancelar
      const r = await enCola(async () => {
        if (gen !== generacionCancelar) return null
        return sintetizar(m.archivos, m.texto, m.escalaLongitud, m.locutor, progresoDe(m.id))
      })
      if (!r) enviar({ tipo: 'error', id: m.id, mensaje: MENSAJE_CANCELADO, cancelado: true })
      else enviar({ tipo: 'audio', id: m.id, pcm: r.pcm, frecuencia: r.frecuencia }, [r.pcm.buffer])
      return
    }
    case 'diagnostico': {
      const a = await almacen()
      const info: Record<string, unknown> = { almacen: a.tipo, modelos: await listarModelos(), fonemizador: false }
      try {
        await iniciarOrt()
        info['ort'] = 'listo'
        if (m.modeloPrueba) {
          const s = await ort.InferenceSession.create(new Uint8Array(m.modeloPrueba), { executionProviders: ['wasm'] })
          info['entradasPrueba'] = [...s.inputNames]
          await s.release()
        }
        info['fonemizador'] = typeof (await cargarCrearFonemizador()) === 'function'
      } catch (e) {
        info['errorOrt'] = mensaje(e)
      }
      enviar({ tipo: 'ok', id: m.id, info })
      return
    }
  }
}

ambito.onmessage = (e) => {
  const m = e.data
  atender(m).catch((err) => {
    if ('id' in m) enviar({ tipo: 'error', id: m.id, mensaje: mensaje(err) })
    else console.error('[zenpas/voz] worker de Piper:', err)
  })
}
