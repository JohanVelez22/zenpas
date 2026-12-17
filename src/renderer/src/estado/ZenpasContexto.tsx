/**
 * Estado global de la interfaz: ajustes, información del sistema, conversación actual con streaming,
 * estado del orbe e integración con el hook de voz. Sin librerías: Context + hooks.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { BrainEvent, OrbState, ProviderConfig, Settings, SystemInfo } from '@shared/types'
import { useVoz } from '../voz'
import type { VozApi } from '../voz/tipos'
import { useVozFalsa } from '../mock/vozFalsa'
import { instalarRespondedorCamara } from '@renderer/vision/camara'
import { parametros } from '../mock/zenpasMock'
import { mensajesDesdeHistorial, VISTAS, type MensajeUI, type PestanaAjustes, type TarjetaHerramienta, type Vista } from './tipos'
import { rgbCss, textoParaHablar, uid } from './utilidades'
import { registrarEnInterfaz } from './registro'
import type { FlujoVoz } from '../voz/locutor'

/** herramientas lentas que se anuncian en voz al empezar */
const AVISO_HERRAMIENTA_LENTA: Record<string, string> = {
  ver_pantalla: 'Déjame mirar.',
  leer_pantalla: 'Déjame leer la pantalla.',
  ver_camara: 'Déjame mirar.'
}

export type TipoAviso = 'error' | 'info' | 'exito'
export interface Aviso {
  id: string
  tipo: TipoAviso
  titulo: string
  texto?: string
}

interface ContextoZenpas {
  listo: boolean
  esMock: boolean
  settings: Settings
  actualizar(patch: Partial<Settings>): Promise<void>
  actualizarProveedor(id: string, patch: Partial<ProviderConfig>): Promise<void>
  recargarAjustes(): Promise<void>
  info: SystemInfo | null
  refrescarInfo(): Promise<void>
  orbe: OrbState
  voz: VozApi
  conversacionId: string | null
  mensajes: MensajeUI[]
  generando: boolean
  enviar(texto: string): Promise<void>
  detener(): void
  nuevaConversacion(): void
  abrirConversacion(id: string): Promise<void>
  /** última frase dicha por el usuario (para subtítulos) */
  ultimaFrase: string
  vista: Vista
  irA(v: Vista, pestana?: PestanaAjustes): void
  pestana: PestanaAjustes
  chatAbierto: boolean
  setChatAbierto(v: boolean | ((x: boolean) => boolean)): void
  compacto: boolean
  setCompacto(v: boolean): void
  avisos: Aviso[]
  notificar(tipo: TipoAviso, titulo: string, texto?: string): void
  cerrarAviso(id: string): void
}

const Contexto = createContext<ContextoZenpas | null>(null)

export function useZenpas(): ContextoZenpas {
  const c = useContext(Contexto)
  if (!c) throw new Error('useZenpas fuera de <ProveedorZenpas>')
  return c
}

/** índice del último mensaje del asistente que se está generando */
function indiceEnCurso(m: MensajeUI[]): number {
  for (let i = m.length - 1; i >= 0; i--) if (m[i].rol === 'assistant' && m[i].enCurso) return i
  return -1
}

const esMock = typeof window !== 'undefined' && !!window.__ZENPAS_MOCK__
// Decidido una sola vez al cargar: el orden de hooks no cambia entre renders.
const usarVoz: (o: Parameters<typeof useVoz>[0]) => VozApi = esMock ? useVozFalsa : useVoz

/** solo en el mock: ?chat=1 abre la conversación de ejemplo y ?chat=fase2 la de las herramientas nuevas */
const CHAT_DEMO = ((): string | null => {
  const c = esMock ? parametros.get('chat') : null
  return c === '1' ? 'demo' : c === 'fase2' ? 'fase2' : null
})()

const ESTADOS: OrbState[] = ['reposo', 'escuchando', 'pensando', 'hablando', 'ejecutando', 'error']
const estadoForzado = ((): OrbState | null => {
  const e = esMock ? parametros.get('estado') : null
  return e && (ESTADOS as string[]).includes(e) ? (e as OrbState) : null
})()

export function ProveedorZenpas({ children }: { children: ReactNode }): React.JSX.Element {
  const api = window.zenpas
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [listo, setListo] = useState(false)
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const [orbeRemoto, setOrbeRemoto] = useState<OrbState>('reposo')
  const [orbeLocal, setOrbeLocal] = useState<OrbState | null>(null)
  const [conversacionId, setConversacionId] = useState<string | null>(null)
  const [mensajes, setMensajes] = useState<MensajeUI[]>([])
  const [generando, setGenerando] = useState(false)
  const [ultimaFrase, setUltimaFrase] = useState('')
  const [vista, setVista] = useState<Vista>(() => {
    const v = esMock ? parametros.get('vista') : null
    return ((VISTAS as string[]).includes(v ?? '') ? v : 'inicio') as Vista
  })
  const [pestana, setPestana] = useState<PestanaAjustes>(() => ((esMock && parametros.get('tab')) || 'general') as PestanaAjustes)
  const [chatAbierto, setChatAbierto] = useState(esMock && !!CHAT_DEMO)
  const [compacto, setCompactoEstado] = useState(esMock && parametros.get('compacto') === '1')
  const [avisos, setAvisos] = useState<Aviso[]>([])

  const conversacionRef = useRef<string | null>(null)
  conversacionRef.current = conversacionId
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  /* ───── avisos ───── */
  const cerrarAviso = useCallback((id: string) => setAvisos((a) => a.filter((x) => x.id !== id)), [])
  const notificar = useCallback(
    (tipo: TipoAviso, titulo: string, texto?: string) => {
      const id = uid()
      setAvisos((a) => [...a.slice(-3), { id, tipo, titulo, texto }])
      setTimeout(() => cerrarAviso(id), tipo === 'error' ? 8000 : 4000)
    },
    [cerrarAviso]
  )

  /* ───── ajustes ───── */
  const recargarAjustes = useCallback(async () => {
    setSettings(await api.settings.get())
  }, [api])

  const actualizar = useCallback(
    async (patch: Partial<Settings>) => {
      setSettings((s) => ({ ...s, ...patch }))
      try {
        setSettings(await api.settings.update(patch))
      } catch (e) {
        notificar('error', 'No se pudieron guardar los ajustes', String((e as Error)?.message ?? e))
        void recargarAjustes()
      }
    },
    [api, notificar, recargarAjustes]
  )

  const actualizarProveedor = useCallback(
    async (id: string, patch: Partial<ProviderConfig>) => {
      const providers = settingsRef.current.providers.map((p) => (p.id === id ? { ...p, ...patch } : p))
      await actualizar({ providers })
    },
    [actualizar]
  )

  const refrescarInfo = useCallback(async () => {
    try {
      setInfo(await api.system.info())
    } catch {
      /* el main puede no estar listo aún */
    }
  }, [api])

  useEffect(() => {
    let vivo = true
    void (async () => {
      try {
        const s = await api.settings.get()
        if (vivo) setSettings(s)
      } catch (e) {
        notificar('error', 'No se pudieron leer los ajustes', String(e))
      } finally {
        if (vivo) setListo(true)
      }
    })()
    void refrescarInfo()
    const t = setInterval(() => void refrescarInfo(), 15000)
    const off = api.system.onOrbState((s) => setOrbeRemoto(s))
    return () => {
      vivo = false
      clearInterval(t)
      off()
    }
  }, [api, notificar, refrescarInfo])

  // la cámara solo se enciende cuando el proceso principal pide un fotograma (herramienta ver_camara)
  useEffect(() => instalarRespondedorCamara(), [])

  // color de acento → variables CSS
  useEffect(() => {
    const raiz = document.documentElement
    raiz.style.setProperty('--acento', settings.theme.accent)
    raiz.style.setProperty('--acento-rgb', rgbCss(settings.theme.accent))
  }, [settings.theme.accent])

  /* ───── voz ───── */
  const enviarRef = useRef<(t: string) => Promise<void>>(async () => undefined)
  const voz = usarVoz({
    settings: settings.voice,
    habilitado: listo && settings.onboardingDone,
    onTranscripcion: (t) => void enviarRef.current(t)
  })
  const vozRef = useRef(voz)
  /** respuesta que se está hablando mientras se escribe */
  const flujoVozRef = useRef<FlujoVoz | null>(null)
  vozRef.current = voz

  /* ───── cerebro ───── */
  const enviar = useCallback(
    async (texto: string) => {
      const limpio = texto.trim()
      if (!limpio) return
      vozRef.current.callar()
      setUltimaFrase(limpio)
      setMensajes((m) => [...m, { id: uid(), rol: 'user', texto: limpio, creado: Date.now(), herramientas: [] }])
      setGenerando(true)
      setOrbeLocal('pensando')
      try {
        const { conversationId } = await api.brain.send(conversacionRef.current, limpio)
        conversacionRef.current = conversationId
        setConversacionId(conversationId)
      } catch (e) {
        setGenerando(false)
        setOrbeLocal(null)
        notificar('error', 'No se pudo enviar el mensaje', String((e as Error)?.message ?? e))
      }
    },
    [api, notificar]
  )
  enviarRef.current = enviar

  const detener = useCallback(() => {
    vozRef.current.callar()
    if (conversacionRef.current) void api.brain.stop(conversacionRef.current)
    setGenerando(false)
    setOrbeLocal(null)
    setMensajes((m) => m.map((x) => (x.enCurso ? { ...x, enCurso: false } : x)))
  }, [api])

  const nuevaConversacion = useCallback(() => {
    if (generando) detener()
    setConversacionId(null)
    conversacionRef.current = null
    setMensajes([])
    setUltimaFrase('')
  }, [detener, generando])

  const abrirConversacion = useCallback(
    async (id: string) => {
      const c = await api.conversations.get(id)
      if (!c) {
        notificar('error', 'Esa conversación ya no existe')
        return
      }
      setConversacionId(c.id)
      conversacionRef.current = c.id
      setMensajes(mensajesDesdeHistorial(c.messages))
      setVista('inicio')
      setChatAbierto(true)
    },
    [api, notificar]
  )

  // conversación de ejemplo para el mock
  useEffect(() => {
    if (esMock && CHAT_DEMO) void abrirConversacion(CHAT_DEMO)
  }, [abrirConversacion])

  useEffect(() => {
    const deEsta = (cid: string): boolean => conversacionRef.current === null || conversacionRef.current === cid
    const conMensajeEnCurso = (m: MensajeUI[], f: (x: MensajeUI) => MensajeUI, crear = true): MensajeUI[] => {
      const i = indiceEnCurso(m)
      if (i >= 0) return m.map((x, j) => (j === i ? f(x) : x))
      if (!crear) return m
      return [...m, f({ id: uid(), rol: 'assistant', texto: '', creado: Date.now(), enCurso: true, herramientas: [] })]
    }

    const alEvento = (e: BrainEvent): void => {
      if (!deEsta(e.conversationId)) return
      if (conversacionRef.current === null) {
        conversacionRef.current = e.conversationId
        setConversacionId(e.conversationId)
      }
      switch (e.type) {
        case 'start':
          setOrbeLocal('pensando')
          void flujoVozRef.current?.terminar().catch(() => undefined)
          flujoVozRef.current = null
          setMensajes((m) => {
            const i = indiceEnCurso(m)
            // si ya había un mensaje en curso sin texto (solo herramientas), se reutiliza
            if (i >= 0 && !m[i].texto) return m.map((x, j) => (j === i ? { ...x, id: e.messageId } : x))
            return [...m.map((x) => (x.enCurso ? { ...x, enCurso: false } : x)), { id: e.messageId, rol: 'assistant', texto: '', creado: Date.now(), enCurso: true, herramientas: [] }]
          })
          break
        case 'token':
          setMensajes((m) => conMensajeEnCurso(m, (x) => ({ ...x, texto: x.texto + e.text })))
          // la voz empieza con la primera oración, sin esperar a que termine de escribir
          if (settingsRef.current.voice.speakResponses) {
            flujoVozRef.current ??= vozRef.current.hablarEnFlujo(textoParaHablar)
            flujoVozRef.current?.agregar(e.text)
          }
          break
        case 'tool-start': {
          setOrbeLocal('ejecutando')
          // mirar la pantalla o la cámara tarda unos segundos: se avisa en voz en vez de quedarse callado
          const aviso = AVISO_HERRAMIENTA_LENTA[e.call.name]
          if (aviso && settingsRef.current.voice.speakResponses) {
            flujoVozRef.current ??= vozRef.current.hablarEnFlujo(textoParaHablar)
            flujoVozRef.current?.agregar(`${aviso} `)
          }
          const tarjeta: TarjetaHerramienta = { id: e.call.id, nombre: e.call.name, argumentos: e.call.arguments, estado: 'ejecutando', inicio: Date.now() }
          setMensajes((m) => conMensajeEnCurso(m, (x) => ({ ...x, herramientas: [...x.herramientas, tarjeta] })))
          break
        }
        case 'tool-end':
          setOrbeLocal('pensando')
          setMensajes((m) =>
            m.map((x) =>
              x.herramientas.some((h) => h.id === e.callId)
                ? { ...x, herramientas: x.herramientas.map((h) => (h.id === e.callId ? { ...h, estado: e.ok ? 'ok' : 'error', resultado: e.result, fin: Date.now() } : h)) }
                : x
            )
          )
          break
        case 'end': {
          setGenerando(false)
          // el cerebro puede haber cambiado ajustes (nombre aprendido con «me llamo…», formato de hora por voz)
          void api.settings
            .get()
            .then((s) => setSettings((a) => (a.userName === s.userName && a.timeFormat === s.timeFormat ? a : { ...a, userName: s.userName, timeFormat: s.timeFormat })))
            .catch(() => undefined)
          const texto = e.message.content
          setMensajes((m) => conMensajeEnCurso(m, (x) => ({ ...x, id: e.message.id, texto: texto || x.texto, enCurso: false }), !!texto))
          const s = settingsRef.current
          const flujo = flujoVozRef.current
          flujoVozRef.current = null
          if (flujo) {
            setOrbeLocal(null)
            void flujo.terminar().catch(() => undefined)
          } else if (s.voice.speakResponses && texto.trim()) {
            setOrbeLocal('hablando')
            void vozRef.current
              .hablar(textoParaHablar(texto))
              .catch(() => undefined)
              .finally(() => setOrbeLocal(null))
          } else setOrbeLocal(null)
          break
        }
        case 'efecto':
          window.dispatchEvent(new CustomEvent('zenpas:efecto', { detail: e.efecto }))
          break
        case 'error':
          setGenerando(false)
          void flujoVozRef.current?.terminar().catch(() => undefined)
          flujoVozRef.current = null
          setOrbeLocal('error')
          setMensajes((m) => conMensajeEnCurso(m, (x) => ({ ...x, enCurso: false, error: e.error }), false))
          notificar('error', 'El cerebro devolvió un error', e.error)
          // el proceso principal descarta el duplicado si ya lo registró él mismo
          registrarEnInterfaz('error', 'cerebro', e.error, `Conversación: ${e.conversationId}`)
          setTimeout(() => setOrbeLocal((o) => (o === 'error' ? null : o)), 3000)
          break
      }
    }
    return api.brain.onEvent(alEvento)
  }, [api, notificar])

  /* ───── estado del orbe ───── */
  const orbe: OrbState = useMemo(() => {
    if (estadoForzado) return estadoForzado
    if (voz.hablando) return 'hablando'
    if (voz.estado === 'escuchando') return 'escuchando'
    if (voz.estado === 'procesando') return 'pensando'
    if (orbeLocal) return orbeLocal
    return orbeRemoto
  }, [voz.hablando, voz.estado, orbeLocal, orbeRemoto])

  const irA = useCallback((v: Vista, p?: PestanaAjustes) => {
    setVista(v)
    if (p) setPestana(p)
  }, [])

  const setCompacto = useCallback(
    (v: boolean) => {
      setCompactoEstado(v)
      api.window.setCompact(v)
    },
    [api]
  )

  const valor: ContextoZenpas = {
    listo,
    esMock,
    settings,
    actualizar,
    actualizarProveedor,
    recargarAjustes,
    info,
    refrescarInfo,
    orbe,
    voz,
    conversacionId,
    mensajes,
    generando,
    enviar,
    detener,
    nuevaConversacion,
    abrirConversacion,
    ultimaFrase,
    vista,
    irA,
    pestana,
    chatAbierto,
    setChatAbierto,
    compacto,
    setCompacto,
    avisos,
    notificar,
    cerrarAviso
  }
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>
}
