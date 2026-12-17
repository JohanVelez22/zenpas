/**
 * Oído y voz de Zenpas: hook React `useVoz`.
 *
 * ```tsx
 * const voz = useVoz({ settings: ajustes.voice, habilitado: micActivo, onTranscripcion: enviarAlCerebro })
 * // voz.estado, voz.nivelRef (para el orbe), voz.activar(), voz.hablar(texto)...
 * ```
 */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { MotorVoz } from './motor'
import type { OpcionesVoz, VozApi } from './tipos'
import type { ApiHuella } from './huella/tipos'

export type { EstadoVoz, OpcionesVoz, VozApi, VozNeuralInfo } from './tipos'
export { VOCES_NEURALES, VOZ_NEURAL_PREDETERMINADA, buscarVozNeural } from './vocesNeurales'
export { limpiarTexto, trocearOraciones } from './limpiarTexto'
export { buscarPalabraClave } from './palabraClave'

export function useVoz(opts: OpcionesVoz): VozApi {
  const nivelRef = useRef(0)
  const motorRef = useRef<MotorVoz | null>(null)
  if (!motorRef.current) motorRef.current = new MotorVoz(nivelRef)
  const motor = motorRef.current

  const snap = useSyncExternalStore(motor.suscribir, motor.instantanea, motor.instantanea)

  // el callback siempre es el último sin reconfigurar el motor en cada render
  const callbackRef = useRef(opts.onTranscripcion)
  useEffect(() => {
    callbackRef.current = opts.onTranscripcion
  })
  const entregar = useCallback((texto: string) => callbackRef.current(texto), [])
  const rechazoRef = useRef(opts.onRechazo)
  useEffect(() => {
    rechazoRef.current = opts.onRechazo
  })
  const rechazar = useCallback((similitud: number) => rechazoRef.current?.(similitud), [])

  useEffect(() => {
    motor.configurar(opts.settings, opts.habilitado, entregar, rechazar)
  }, [motor, opts.settings, opts.habilitado, entregar, rechazar])

  useEffect(() => () => motor.destruir(), [motor])

  // push-to-talk global (atajo registrado en el proceso principal)
  useEffect(() => {
    const z = typeof window !== 'undefined' ? (window as Partial<Window>).zenpas : undefined
    if (!z?.voice?.onPushToTalk) return
    return z.voice.onPushToTalk((pulsado) => {
      if (pulsado) motor.alternarPulsar()
    })
  }, [motor])

  const activar = useCallback(() => motor.activar(), [motor])
  const detener = useCallback(() => motor.detener(), [motor])
  const hablar = useCallback((texto: string) => motor.hablar(texto), [motor])
  const hablarEnFlujo = useCallback((preparar?: (texto: string) => string) => motor.hablarEnFlujo(preparar), [motor])
  const callar = useCallback(() => motor.callar(), [motor])
  const descargarVozNeural = useCallback((id: string) => motor.descargarVozNeural(id), [motor])
  const borrarVozNeural = useCallback((id: string) => motor.borrarVozNeural(id), [motor])

  // la huella se lee al abrir Ajustes aunque la verificación esté apagada
  useEffect(() => {
    void motor.huellaGestor.inicializar()
  }, [motor])
  const huella = useMemo<ApiHuella>(() => {
    const g = motor.huellaGestor
    return {
      estado: snap.huella,
      grabarFrase: (o) => motor.grabarFrase(o),
      extraer: (a) => g.extraer(a),
      guardar: (v) => g.guardar(v),
      borrar: () => g.borrar(),
      comparar: (a) => g.comparar(a),
      setNoObedecerSiFalla: (x) => g.setNoObedecerSiFalla(x),
      prepararModelo: () => g.prepararModelo()
    }
  }, [motor, snap.huella])

  return useMemo<VozApi>(
    () => ({
      estado: snap.estado,
      cargaModelo: snap.cargaModelo,
      error: snap.error,
      hablando: snap.hablando,
      nivelRef,
      activar,
      detener,
      hablar,
      hablarEnFlujo,
      callar,
      voces: snap.voces,
      vocesNeurales: snap.vocesNeurales,
      cargaVozNeural: snap.cargaVozNeural,
      descargarVozNeural,
      borrarVozNeural,
      ultimaVerificacion: snap.ultimaVerificacion,
      ultimaFrase: snap.ultimaFrase,
      huella,
      calibrarMicrofono: (o) => motor.calibrarMicrofono(o)
    }),
    [motor, snap, activar, detener, hablar, hablarEnFlujo, callar, descargarVozNeural, borrarVozNeural, huella]
  )
}
