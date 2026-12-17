/**
 * Hook de voz simulado para el navegador (modo mock). Cumple VozApi sin micrófono ni modelos:
 * genera un nivel de audio sintético y "habla" con speechSynthesis si existe.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { EstadoVoz, OpcionesVoz, VozApi } from '../voz/tipos'
import { VOCES_NEURALES } from '../voz/vocesNeurales'
import { useHuellaSimulada } from '../voz/huella/simulada'

export function useVozFalsa(opciones: OpcionesVoz): VozApi {
  const nivelRef = useRef(0)
  const [estado, setEstado] = useState<EstadoVoz>('reposo')
  const [hablando, setHablando] = useState(false)
  const opcionesRef = useRef(opciones)
  opcionesRef.current = opciones
  const estadoRef = useRef({ estado, hablando })
  estadoRef.current = { estado, hablando }
  // huella vocal simulada (Ajustes > Voz > Reconocer mi voz); mientras «graba» el medidor se mueve
  const grabandoHuella = useRef(false)
  const huella = useHuellaSimulada(grabandoHuella)

  // nivel sintético: ruido suave en reposo, ondas vivas al escuchar o hablar
  useEffect(() => {
    let raf = 0
    const t0 = performance.now()
    const paso = (): void => {
      const t = (performance.now() - t0) / 1000
      const { estado: e, hablando: h } = estadoRef.current
      const vivo = e === 'escuchando' || h || grabandoHuella.current || /escuchando|hablando/.test(location.search)
      const base = vivo ? 0.35 + 0.3 * Math.abs(Math.sin(t * 7.3)) * Math.abs(Math.sin(t * 2.1 + 1)) : 0.03
      nivelRef.current = Math.min(1, base + Math.random() * (vivo ? 0.2 : 0.02))
      raf = requestAnimationFrame(paso)
    }
    raf = requestAnimationFrame(paso)
    return () => cancelAnimationFrame(raf)
  }, [])

  const activar = useCallback(() => {
    setEstado('escuchando')
    setTimeout(() => {
      setEstado('procesando')
      setTimeout(() => {
        setEstado('reposo')
        opcionesRef.current.onTranscripcion('¿Qué tiempo hace hoy en Madrid?')
      }, 500)
    }, 2200)
  }, [])

  const detener = useCallback(() => setEstado('reposo'), [])

  const hablar = useCallback(async (texto: string) => {
    setHablando(true)
    await new Promise((r) => setTimeout(r, Math.min(6000, 600 + texto.length * 35)))
    setHablando(false)
  }, [])

  const callar = useCallback(() => setHablando(false), [])

  // voces neurales: Claude ya descargada y Daniela a medio descargar (para las capturas)
  const [instaladas, setInstaladas] = useState<string[]>(['es_MX-claude-high', 'es_ES-carlfm-x_low'])
  // como el hook real: un único progreso 0..1 de la voz que se está descargando
  const [carga, setCarga] = useState(0)
  const descargarVozNeural = useCallback(async (id: string) => {
    for (let f = 0; f < 1; f += 0.08) {
      setCarga(f)
      await new Promise((r) => setTimeout(r, 180))
    }
    setCarga(1)
    setInstaladas((x) => [...new Set([...x, id])])
  }, [])
  const borrarVozNeural = useCallback(async (id: string) => {
    setInstaladas((x) => x.filter((y) => y !== id))
  }, [])

  return {
    estado: opciones.habilitado ? estado : 'inactivo',
    cargaModelo: 1,
    hablando,
    nivelRef,
    activar,
    detener,
    hablar,
    hablarEnFlujo: () => null,
    callar,
    vocesNeurales: VOCES_NEURALES.map((v) => ({
      id: v.id,
      nombre: v.nombre,
      acento: v.acento,
      genero: v.genero,
      calidad: v.calidad,
      tamanoMB: v.tamanoMB,
      descargada: instaladas.includes(v.id),
      recomendada: v.recomendada,
      descripcion: v.descripcion
    })),
    cargaVozNeural: carga,
    descargarVozNeural,
    borrarVozNeural,
    huella,
    calibrarMicrofono: async () => {
      await new Promise((r) => setTimeout(r, 1200))
      return { pisoDb: -52, vozDb: -38, sensibilidad: 0.62 }
    },
    ultimaVerificacion: { similitud: 0.86, aceptada: true, ts: Date.now() - 4 * 60_000 },
    voces: [
      { id: 'Microsoft Elvira Online (Natural) - Spanish (Spain)', nombre: 'Elvira (Natural)', idioma: 'es-ES' },
      { id: 'Microsoft Alvaro Online (Natural) - Spanish (Spain)', nombre: 'Álvaro (Natural)', idioma: 'es-ES' },
      { id: 'Microsoft Dalia Online (Natural) - Spanish (Mexico)', nombre: 'Dalia (Natural)', idioma: 'es-MX' },
      { id: 'Microsoft Helena - Spanish (Spain)', nombre: 'Helena', idioma: 'es-ES' }
    ]
  }
}
