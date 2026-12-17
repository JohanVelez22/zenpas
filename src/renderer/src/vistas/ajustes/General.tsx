import { DEFAULT_PERSONALITY } from '@shared/defaults'
import { useZenpas } from '../../estado/ZenpasContexto'
import { CampoAtajo, CampoTexto, Fila, Interruptor, Seccion, Segmentado, Selector } from '../../componentes/Controles'
import { opcionesPaises, PREFIJO_PREDETERMINADO } from '../../estado/telefonos'

const IDIOMAS = [
  { valor: 'es', texto: 'Español' },
  { valor: 'en', texto: 'Inglés' },
  { valor: 'pt', texto: 'Portugués' },
  { valor: 'fr', texto: 'Francés' },
  { valor: 'it', texto: 'Italiano' },
  { valor: 'de', texto: 'Alemán' }
]

export function AjustesGeneral(): React.JSX.Element {
  const { settings: s, actualizar } = useZenpas()
  return (
    <>
      <Seccion titulo="Identidad" descripcion="Cómo se llama tu asistente y cómo te llama a ti.">
        <Fila titulo="Nombre del asistente">
          <CampoTexto valor={s.assistantName} onGuardar={(v) => void actualizar({ assistantName: v.trim() || 'Zenpas' })} ancho={240} etiqueta="Nombre del asistente" />
        </Fila>
        <Fila titulo="Tu nombre" descripcion="Lo usa para dirigirse a ti.">
          <CampoTexto valor={s.userName} onGuardar={(v) => void actualizar({ userName: v.trim() })} placeholder="Por ejemplo, Ana" ancho={240} etiqueta="Tu nombre" />
        </Fila>
        <Fila titulo="Idioma" descripcion="Idioma de las respuestas.">
          <Selector valor={s.language} opciones={IDIOMAS} onCambiar={(v) => void actualizar({ language: v, voice: { ...s.voice, language: v } })} etiqueta="Idioma" />
        </Fila>
        <Fila titulo="País por defecto" descripcion="Prefijo que se añade a los teléfonos escritos sin «+» al enviar mensajes o guardar contactos.">
          <Selector
            valor={s.defaultCountryCode || PREFIJO_PREDETERMINADO}
            opciones={opcionesPaises(s.defaultCountryCode)}
            onCambiar={(v) => void actualizar({ defaultCountryCode: v })}
            etiqueta="País por defecto"
          />
        </Fila>
        <Fila titulo="Formato de hora" descripcion="Cómo se muestra y se dice la hora.">
          <Segmentado
            valor={s.timeFormat ?? '12h'}
            opciones={[
              { valor: '12h', texto: '12 horas (5:30 p. m.)' },
              { valor: '24h', texto: '24 horas (17:30)' }
            ]}
            onCambiar={(v) => void actualizar({ timeFormat: v })}
            etiqueta="Formato de hora"
          />
        </Fila>
        <Fila titulo="Música" descripcion="Dónde poner las canciones si no dices el servicio. Si dices «en YouTube» o «en Spotify», se usa ese.">
          <Selector
            valor={s.musicService ?? 'auto'}
            opciones={[
              { valor: 'auto', texto: 'Automático (Spotify si está instalado)' },
              { valor: 'spotify', texto: 'Spotify' },
              { valor: 'youtube', texto: 'YouTube' },
              { valor: 'youtube_music', texto: 'YouTube Music' }
            ]}
            onCambiar={(v) => void actualizar({ musicService: v as 'auto' | 'spotify' | 'youtube' | 'youtube_music' })}
            etiqueta="Servicio de música"
          />
        </Fila>
        <Fila
          titulo="Personalidad"
          apilada
          descripcion={
            <>
              Instrucciones que el asistente sigue siempre.{' '}
              <button type="button" className="enlace" onClick={() => void actualizar({ personality: DEFAULT_PERSONALITY })}>
                Restaurar la original
              </button>
            </>
          }
        >
          <CampoTexto valor={s.personality} onGuardar={(v) => void actualizar({ personality: v })} multilinea filas={5} etiqueta="Personalidad" />
        </Fila>
      </Seccion>
      <Seccion titulo="Inicio y ventana">
        <Fila titulo="Iniciar con Windows" descripcion="Arranca oculto en la bandeja al encender el equipo.">
          <Interruptor activo={s.startWithWindows} onCambiar={(v) => void actualizar({ startWithWindows: v })} etiqueta="Iniciar con Windows" />
        </Fila>
        <Fila titulo="Iniciar minimizado" descripcion="No muestra la ventana al abrir; sigue escuchando.">
          <Interruptor activo={s.startMinimized} onCambiar={(v) => void actualizar({ startMinimized: v })} etiqueta="Iniciar minimizado" />
        </Fila>
        <Fila titulo="Siempre encima" descripcion="La ventana queda por encima de las demás.">
          <Interruptor activo={s.alwaysOnTop} onCambiar={(v) => void actualizar({ alwaysOnTop: v })} etiqueta="Siempre encima" />
        </Fila>
      </Seccion>
      <Seccion titulo="Atajos de teclado" descripcion="Funcionan aunque la ventana esté oculta. Pulsa un atajo para cambiarlo.">
        <Fila titulo="Mostrar u ocultar">
          <CampoAtajo valor={s.globalHotkey} onGuardar={(v) => void actualizar({ globalHotkey: v })} etiqueta="Mostrar u ocultar" />
        </Fila>
        <Fila titulo="Hablar ahora" descripcion="Empieza a escuchar sin decir la palabra de activación.">
          <CampoAtajo valor={s.voice.pushToTalkHotkey} onGuardar={(v) => void actualizar({ voice: { ...s.voice, pushToTalkHotkey: v } })} etiqueta="Hablar ahora" />
        </Fila>
      </Seccion>
    </>
  )
}
