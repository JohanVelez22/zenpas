/**
 * Efecto de autodestrucción (huevo de pascua), contado como la muerte de un núcleo: durante la
 * cuenta el núcleo pasa del cian sano de Zenpas a ámbar, naranja y rojo (sobrecalentado, con la
 * temperatura en pantalla y toda la alerta tiñéndose del mismo color), se agrieta e implosiona;
 * estalla (destello, onda, anillo, rocas) y luego los fragmentos vuelven, se enfrían a cian y el
 * núcleo se reconstruye con las grietas cicatrizando. Respeta «reducir movimiento».
 *
 * Va al compás de la voz: cada número aparece cuando la voz lo dice, la explosión llega con el
 * «¡bum!» y el rearmado con la frase siguiente (ver estado/sincroniaVoz.ts). Mientras la voz no
 * dice el siguiente hito, la animación lo espera; si la voz no habla (desactivada o falla), la
 * secuencia sigue su propio reloj.
 */
import { useEffect, useRef, useState } from 'react'
import { useZenpas } from '../estado/ZenpasContexto'
import { hitosEnFrase, type Hito } from '../estado/sincroniaVoz'
import { EVENTO_FRASE_VOZ, type FraseVoz } from '../voz/locutor'
import { colorCalor, crearExplosion, dibujarExplosion, dibujarNucleoCritico, gradosNucleo, type Explosion } from './explosionNucleo'
import { crearFragmentos, dibujarFragmentos, dibujarGrietasPantalla, type Fragmento } from './pantallaRota'

const CUENTA_MS = 900 // por número, al ritmo de la voz («cinco... cuatro...»)
const INICIO_CUENTA = 600
const T_EXPLOSION = INICIO_CUENTA + CUENTA_MS * 5 // 5100
const T_REARMADO = T_EXPLOSION + 3400 // la voz dice «sistema destruido» y luego anuncia el reinicio hacia aquí
const T_FIN = T_REARMADO + 2200

/** sin voz en este tiempo, la secuencia sigue su propio reloj */
const ESPERA_VOZ_MS = 3000
/** como mucho se espera esto a la voz en cada hito; después la secuencia sigue sola */
const RETENCION_MAX_MS = 1400
/** pase lo que pase con la voz, la secuencia no dura más que esto */
const DURACION_MAX_MS = 20_000
/** la explosión y «SISTEMA DESTRUIDO» se ven al menos esto antes de rearmarse */
const EXPLOSION_MIN_MS = 2600

/** instante de la secuencia en que ocurre cada hito */
function anclaDe(h: Hito): number {
  if (h === 'bum') return T_EXPLOSION
  if (h === 'rearme') return T_REARMADO
  return INICIO_CUENTA + (5 - h) * CUENTA_MS
}
/** calor del núcleo (0 = sano … 1 = a punto de estallar) en el instante `t` de la secuencia */
function calorEn(t: number): number {
  return Math.min(1, Math.max(0, (t - INICIO_CUENTA + 200) / (T_EXPLOSION - INICIO_CUENTA + 200)))
}
/** desaceleración suave (para que los fragmentos encajen sin golpe) */
const facilSalida = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3
const ANCLAS = [INICIO_CUENTA, ...[4, 3, 2, 1].map((n) => anclaDe(n as Hito)), T_EXPLOSION, T_REARMADO]

type Fase = 'alerta' | 'explosion' | 'rearmado' | 'fin'

/** «SISTEMA DESTRUIDO», solo eso: grande, con glitch, cuando la pantalla ya se ha roto */
function TituloDestruido({ ms }: { ms: number }): React.JSX.Element | null {
  if (ms < 350) return null
  return (
    <div className="ad-titulo" aria-label="Sistema destruido">
      <div className="autodestruccion-glitch" data-texto="SISTEMA DESTRUIDO">
        SISTEMA DESTRUIDO
      </div>
    </div>
  )
}

/** aparición de cada número calculada con el reloj de la secuencia (no depende de animaciones CSS) */
function estiloNumero(t: number): React.CSSProperties {
  const f = ((t - INICIO_CUENTA) % CUENTA_MS) / CUENTA_MS
  const entrada = Math.min(1, f / 0.1)
  const salida = f > 0.8 ? (f - 0.8) / 0.2 : 0
  const escala = 2.2 - 1.2 * (1 - (1 - entrada) ** 3) - 0.3 * salida
  return { transform: `scale(${escala.toFixed(3)})`, opacity: entrada * (1 - salida), filter: `blur(${((1 - entrada) * 8).toFixed(1)}px)` }
}

export function Autodestruccion(): React.JSX.Element | null {
  const { detener, settings } = useZenpas()
  const hablaRespuestas = useRef(true)
  hablaRespuestas.current = settings.voice.speakResponses !== false
  const [activo, setActivo] = useState(false)
  const [t, setT] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const reducido = useRef(false)
  const captura = useRef<ImageBitmap | null>(null)

  useEffect(() => {
    const alEfecto = (e: Event): void => {
      if ((e as CustomEvent<string>).detail !== 'autodestruccion') return
      reducido.current = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      captura.current = null
      const empezar = (): void => {
        setT(0)
        setActivo(true)
      }
      // se fotografía la ventana antes de la alerta: esa imagen es la que se rompe en pedazos
      const limite = new Promise<null>((r) => setTimeout(() => r(null), 450))
      void Promise.race([
        (window.zenpas.window.capturar?.() ?? Promise.resolve(null))
          .then((b) => (b ? createImageBitmap(new Blob([b], { type: 'image/png' })) : null))
          .catch(() => null),
        limite
      ]).then((img) => {
        captura.current = img
        empezar()
      })
    }
    window.addEventListener('zenpas:efecto', alEfecto)
    return () => window.removeEventListener('zenpas:efecto', alEfecto)
  }, [])

  // reloj de la secuencia, guiado por la voz + dibujo de partículas
  useEffect(() => {
    if (!activo) return
    /** posición de la secuencia en `desde` (performance.now()) */
    // si Zenpas no va a hablar, no se espera a la voz
    const inicio = performance.now()
    const reloj = {
      base: 0,
      desde: inicio,
      vista: 0,
      conVoz: false,
      ultimaVoz: hablaRespuestas.current ? inicio : -Infinity,
      /** hito ante el que se está esperando a la voz, desde cuándo, y los que ya no se esperan */
      retenidoEn: -1,
      retenidoDesde: 0,
      soltados: new Set<number>()
    }
    const posicion = (ahora: number): number => reloj.base + (ahora - reloj.desde)
    const temporizadores: ReturnType<typeof setTimeout>[] = []
    const saltarA = (h: Hito): void => {
      const ahora = performance.now()
      const actual = posicion(ahora)
      const destino = anclaDe(h)
      if (h === 'rearme' && actual < T_EXPLOSION + EXPLOSION_MIN_MS && actual >= T_EXPLOSION) {
        // que la explosión se vea un momento antes de rearmarse
        temporizadores.push(setTimeout(() => saltarA('rearme'), T_EXPLOSION + EXPLOSION_MIN_MS - actual))
        return
      }
      reloj.ultimaVoz = Math.max(reloj.ultimaVoz, ahora)
      // nunca hacia atrás: si la voz dice un número que ya se mostró (iba por detrás), la animación
      // no lo repite (caso real: 5, 4, 5, 4, 3…); solo espera a que la voz la alcance
      if (destino <= actual) return
      reloj.base = destino
      reloj.desde = ahora
    }
    const alHablar = (e: Event): void => {
      const f = (e as CustomEvent<FraseVoz>).detail
      if (!f) return
      reloj.conVoz = true
      // la voz sigue ocupada mientras suena este trozo
      reloj.ultimaVoz = performance.now() + (f.duracionMs ?? 0)
      const yaExploto = posicion(performance.now()) >= T_EXPLOSION
      for (const { hito, retrasoMs } of hitosEnFrase(f, yaExploto)) {
        if (retrasoMs <= 0) saltarA(hito)
        else temporizadores.push(setTimeout(() => saltarA(hito), retrasoMs))
      }
    }
    window.addEventListener(EVENTO_FRASE_VOZ, alHablar)
    let raf = 0
    let explosion: Explosion | null = null
    let fragmentos: Fragmento[] | null = null
    /** segundos de vuelo de los fragmentos cuando empezó el rearmado (para devolverlos a su sitio) */
    let vueloAlRearmar = 0
    const ctx = canvas.current?.getContext('2d') ?? null
    const tick = (ahora: number): void => {
      let dt = posicion(ahora)
      // con voz (o esperándola al principio), no adelantarse al siguiente hito que aún no se ha dicho
      const esperando = ahora - reloj.ultimaVoz < ESPERA_VOZ_MS && ahora - inicio < DURACION_MAX_MS
      if (esperando && (reloj.conVoz || reloj.vista < INICIO_CUENTA)) {
        // siguiente hito aún no alcanzado (nunca hacia atrás)
        // (desde lo último que se mostró: con fotogramas lentos dt puede saltarse el hito)
        const pasada = ANCLAS.filter((a) => a <= Math.max(reloj.vista, reloj.base)).pop() ?? 0
        const siguiente = ANCLAS.find((a) => a > pasada)
        // se espera antes de que el número empiece a desvanecerse (ver estiloNumero)
        const margen = CUENTA_MS * 0.1
        if (siguiente !== undefined && siguiente !== reloj.retenidoEn) {
          reloj.retenidoEn = siguiente
          reloj.retenidoDesde = ahora
        }
        // si la voz no llega a decir el hito (lenta, otra frase, sin «bum»), no se queda congelada
        // (mientras la voz sigue diciendo el trozo anterior, se espera: si no, el número se adelanta)
        if (siguiente !== undefined && ahora - reloj.retenidoDesde > RETENCION_MAX_MS && ahora > reloj.ultimaVoz + 500) reloj.soltados.add(siguiente)
        if (siguiente !== undefined && !reloj.soltados.has(siguiente) && dt > siguiente - margen) {
          // se queda esperando a la voz (sin acumular tiempo para no saltarse hitos si la voz calla)
          dt = siguiente - margen
          reloj.base = dt
          reloj.desde = ahora
        }
      }
      reloj.vista = dt
      setT(dt)
      const c = canvas.current
      if (c && ctx && !reducido.current) {
        const w = (c.width = c.clientWidth)
        const h = (c.height = c.clientHeight)
        const cx = w / 2
        const cy = h / 2
        ctx.clearRect(0, 0, w, h)
        if (dt >= INICIO_CUENTA - 200 && dt < T_EXPLOSION) {
          // el núcleo (el orbe de Zenpas) entra en estado crítico y se agrieta con la cuenta
          explosion ??= crearExplosion()
          dibujarNucleoCritico(ctx, w, h, calorEn(dt), ahora, explosion)
        }
        fragmentos ??= crearFragmentos(w, h)
        // la pantalla se agrieta en el último medio segundo de la cuenta
        if (dt >= T_EXPLOSION - 500 && dt < T_EXPLOSION) dibujarGrietasPantalla(ctx, w, h, (dt - (T_EXPLOSION - 500)) / 500, fragmentos)
        if (dt >= T_EXPLOSION && dt < T_FIN) {
          explosion ??= crearExplosion()
          const rearme = dt >= T_REARMADO ? Math.min(1, (dt - T_REARMADO) / 1600) : 0
          dibujarExplosion(ctx, w, h, dt - T_EXPLOSION, explosion, rearme)
          // la ventana rota en fragmentos 3D que salen hacia ti; al rearmarse vuelven a su sitio
          const vuelo = (dt - T_EXPLOSION) / 1000
          if (rearme === 0) vueloAlRearmar = Math.min(vuelo, 2.6)
          const tf = rearme > 0 ? vueloAlRearmar * (1 - Math.min(1, facilSalida(rearme / 0.75))) : vuelo
          if (tf < 2.6 || rearme > 0) dibujarFragmentos(ctx, w, h, tf, fragmentos, captura.current)
        }
      }
      if (dt < T_FIN) raf = requestAnimationFrame(tick)
      else setActivo(false)
    }
    raf = requestAnimationFrame(tick)
    document.body.classList.add('autodestruccion-activa')
    return () => {
      window.removeEventListener(EVENTO_FRASE_VOZ, alHablar)
      for (const x of temporizadores) clearTimeout(x)
      cancelAnimationFrame(raf)
      document.body.classList.remove('autodestruccion-activa', 'autodestruccion-temblor', 'autodestruccion-orbe-oculto')
    }
  }, [activo])

  const fase: Fase = t < T_EXPLOSION ? 'alerta' : t < T_REARMADO ? 'explosion' : t < T_FIN ? 'rearmado' : 'fin'

  // temblor de pantalla al final de la cuenta y en la explosión
  useEffect(() => {
    if (!activo || reducido.current) return
    const temblar = t > T_EXPLOSION - 2 * CUENTA_MS && t < T_EXPLOSION + 900
    document.body.classList.toggle('autodestruccion-temblor', temblar)
    // el orbe «estalla»: se oculta durante la explosión y reaparece al rearmarse
    document.body.classList.toggle('autodestruccion-orbe-oculto', t >= INICIO_CUENTA - 200 && t < T_REARMADO + 1200)
  }, [activo, t])

  if (!activo) return null
  const numero = t < INICIO_CUENTA ? null : Math.max(1, 5 - Math.floor((t - INICIO_CUENTA) / CUENTA_MS))
  const destello = t >= T_EXPLOSION && t < T_EXPLOSION + 450
  // toda la alerta toma el color de la temperatura del núcleo
  const calor = calorEn(t)
  const estiloCalor = { '--ad-calor': colorCalor(calor).join(' ') } as React.CSSProperties

  return (
    <div className={`autodestruccion fase-${fase}${reducido.current ? ' reducido' : ''}`} role="alert" aria-live="assertive" style={estiloCalor} onClick={() => setActivo(false)} title="Clic para saltar">
      <canvas ref={canvas} className="autodestruccion-lienzo" aria-hidden="true" />
      {fase === 'alerta' && (
        <div className="autodestruccion-alerta">
          <div className="autodestruccion-rotulo">⚠ SECUENCIA DE AUTODESTRUCCIÓN</div>
          {numero !== null && (
            <div className="autodestruccion-numero" style={estiloNumero(t)}>
              {numero}
            </div>
          )}
          <div className="autodestruccion-temp" aria-hidden="true">
            NÚCLEO {gradosNucleo(calor).toLocaleString('es')} °C {calor < 0.2 ? '· ESTABLE' : calor < 0.5 ? '· SOBRECARGA' : calor < 0.85 ? '▲ SOBRECALENTADO' : '▲▲ CRÍTICO'}
          </div>
          <div className="autodestruccion-barra">
            <span style={{ width: `${Math.min(100, (t / T_EXPLOSION) * 100)}%` }} />
          </div>
          <button
            type="button"
            className="autodestruccion-abortar"
            onClick={(e) => {
              e.stopPropagation()
              detener()
              setActivo(false)
            }}
          >
            Abortar
          </button>
        </div>
      )}
      {destello && <div className="autodestruccion-destello" />}
      {fase === 'explosion' && <TituloDestruido ms={t - T_EXPLOSION} />}
      {fase === 'rearmado' && <div className="autodestruccion-reinicio">Sistemas restaurados</div>}
    </div>
  )
}
