import { useEffect, useState } from 'react'
import type { SttEngine, TtsEngine, VoiceSettings } from '@shared/types'
import { useZenpas } from '../../estado/ZenpasContexto'
import { CampoTexto, Deslizador, Fila, Interruptor, MedidorNivel, Seccion, Segmentado, Selector } from '../../componentes/Controles'
import { IconoAltavoz, IconoCheck, IconoDescargar, IconoLlave, IconoMicro, IconoPapelera } from '../../componentes/Iconos'
import { BarraProgreso } from './MotorLocal'
import { camposNeurales, textoCalidad, textoRecomendada, vozInstalada, type VozNeural } from '../../estado/vozNeural'
import { SeccionHuellaVoz } from './HuellaVoz'
import { formatoHora } from '../../estado/utilidades'
import { MotoresPropios, VocesElevenLabs } from './VocesNube'

const MOTORES: { valor: TtsEngine; titulo: string; texto: string; recomendado?: boolean }[] = [
  { valor: 'neural-local', titulo: 'Neural local', texto: 'Natural y sin internet. Se descarga una vez.', recomendado: true },
  { valor: 'sistema', titulo: 'Windows', texto: 'Voces del sistema, al instante.' },
  { valor: 'openai', titulo: 'OpenAI', texto: 'En la nube. Usa tu clave de OpenAI.' },
  { valor: 'gemini', titulo: 'Google Gemini', texto: 'De las más naturales: cambia de tono según lo que dice. Usa tu clave de Gemini (gratis en AI Studio).' },
  { valor: 'google', titulo: 'Google Chirp HD', texto: 'Voces HD de Google Cloud, muy humanas. Gratis hasta 1 millón de caracteres al mes.' },
  { valor: 'azure', titulo: 'Microsoft (Azure)', texto: 'Voces neuronales muy naturales, con acento colombiano o mexicano. Gratis hasta 500 000 caracteres al mes.' },
  { valor: 'elevenlabs', titulo: 'ElevenLabs', texto: 'Muy realista. Elige o busca la voz aquí mismo.' },
  { valor: 'propio', titulo: 'Motor propio', texto: 'Añade cualquier servicio de voz compatible con OpenAI (Kokoro, LocalAI…).' }
]

/** voces neuronales de Azure en español (las más naturales primero por país) */
const VOCES_AZURE = [
  { valor: 'es-MX-Ximena:DragonHDLatestNeural', texto: 'Ximena HD · la más natural · mujer (emoción automática)' },
  { valor: 'es-MX-Tristan:DragonHDLatestNeural', texto: 'Tristán HD · la más natural · hombre (emoción automática)' },
  { valor: 'es-MX-Valeria:MAI-Voice-2', texto: 'Valeria · expresiva · mujer (cambia de tono)' },
  { valor: 'es-MX-Alejo:MAI-Voice-2', texto: 'Alejo · expresivo, tipo JARVIS · hombre (cambia de tono)' },
  { valor: 'es-MX-JorgeNeural', texto: 'Jorge · México · hombre (cambia de tono)' },
  { valor: 'es-CO-SalomeNeural', texto: 'Salomé · Colombia · mujer' },
  { valor: 'es-CO-GonzaloNeural', texto: 'Gonzalo · Colombia · hombre' },
  { valor: 'es-MX-DaliaNeural', texto: 'Dalia · México · mujer' },
  { valor: 'es-US-PalomaNeural', texto: 'Paloma · EE. UU. · mujer' },
  { valor: 'es-US-AlonsoNeural', texto: 'Alonso · EE. UU. · hombre' },
  { valor: 'es-ES-ElviraNeural', texto: 'Elvira · España · mujer' },
  { valor: 'es-ES-AlvaroNeural', texto: 'Álvaro · España · hombre' },
  { valor: 'es-AR-ElenaNeural', texto: 'Elena · Argentina · mujer' },
  { valor: 'es-AR-TomasNeural', texto: 'Tomás · Argentina · hombre' }
]

/** voces de Gemini TTS (todas hablan español con acento neutro) */
const VOCES_GEMINI = [
  { valor: 'Charon', texto: 'Charon · hombre · informativo, tipo JARVIS' },
  { valor: 'Orus', texto: 'Orus · hombre · firme' },
  { valor: 'Iapetus', texto: 'Iapetus · hombre · claro' },
  { valor: 'Algieba', texto: 'Algieba · hombre · suave' },
  { valor: 'Puck', texto: 'Puck · hombre · animado' },
  { valor: 'Fenrir', texto: 'Fenrir · hombre · enérgico' },
  { valor: 'Enceladus', texto: 'Enceladus · hombre · susurrante' },
  { valor: 'Kore', texto: 'Kore · mujer · firme' },
  { valor: 'Aoede', texto: 'Aoede · mujer · ligera' },
  { valor: 'Leda', texto: 'Leda · mujer · juvenil' },
  { valor: 'Zephyr', texto: 'Zephyr · mujer · brillante' },
  { valor: 'Despina', texto: 'Despina · mujer · suave' },
  { valor: 'Sulafat', texto: 'Sulafat · mujer · cálida' },
  { valor: 'Achernar', texto: 'Achernar · mujer · dulce' }
]

/** voces Chirp 3 HD de Google Cloud en español */
const VOCES_GOOGLE = [
  { valor: 'es-US-Chirp3-HD-Charon', texto: 'Charon · Latinoamérica · hombre' },
  { valor: 'es-US-Chirp3-HD-Orus', texto: 'Orus · Latinoamérica · hombre' },
  { valor: 'es-US-Chirp3-HD-Puck', texto: 'Puck · Latinoamérica · hombre' },
  { valor: 'es-US-Chirp3-HD-Kore', texto: 'Kore · Latinoamérica · mujer' },
  { valor: 'es-US-Chirp3-HD-Aoede', texto: 'Aoede · Latinoamérica · mujer' },
  { valor: 'es-US-Chirp3-HD-Leda', texto: 'Leda · Latinoamérica · mujer' },
  { valor: 'es-ES-Chirp3-HD-Charon', texto: 'Charon · España · hombre' },
  { valor: 'es-ES-Chirp3-HD-Kore', texto: 'Kore · España · mujer' }
]

function ListaVocesNeurales({ seleccionada, onUsar }: { seleccionada: string; onUsar(id: string): void }): React.JSX.Element {
  const { voz, notificar } = useZenpas()
  const n = camposNeurales(voz)
  const [descargando, setDescargando] = useState<string | null>(null)
  const [borrando, setBorrando] = useState<string | null>(null)

  const descargar = async (x: VozNeural): Promise<void> => {
    if (!n.descargar) return
    setDescargando(x.id)
    try {
      await n.descargar(x.id)
      onUsar(x.id)
      notificar('exito', `Voz ${x.nombre} lista`, 'Ya habla sin conexión.')
    } catch (e) {
      notificar('error', 'No se pudo descargar la voz', String((e as Error)?.message ?? e))
    } finally {
      setDescargando(null)
    }
  }
  const borrar = async (x: VozNeural): Promise<void> => {
    if (!n.borrar) return
    try {
      await n.borrar(x.id)
      notificar('info', `Voz ${x.nombre} borrada`)
    } catch (e) {
      notificar('error', 'No se pudo borrar la voz', String((e as Error)?.message ?? e))
    } finally {
      setBorrando(null)
    }
  }

  return (
    <>
      {!n.disponible && <p className="nota">Las voces neurales se activan con la próxima versión del motor de voz. Mientras tanto se usará la voz de Windows.</p>}
      <ul className="lista-items lista-voces" aria-label="Voces neurales">
        {n.voces.map((x) => {
          const instalada = vozInstalada(x)
          const enUso = x.id === seleccionada && instalada
          const p = n.progreso(x.id)
          const progreso = p !== undefined && (!n.cargaEsGlobal || descargando === x.id) ? p : descargando === x.id ? 0 : undefined
          return (
            <li key={x.id} className={`item voz-neural ${enUso ? 'en-uso' : ''}`}>
              <span className={`voz-marca ${enUso ? 'activa' : ''}`} aria-hidden="true">
                {enUso && <IconoCheck tam={12} />}
              </span>
              <div className="item-cuerpo">
                <p className="voz-titulo">
                  <strong>{x.nombre}</strong> <span className="tenue">{x.acento ?? x.idioma}</span>
                  {x.recomendada && <span className="insignia acento">{textoRecomendada(x.recomendada)}</span>}
                </p>
                {x.descripcion && <p className="tenue">{x.descripcion}</p>}
                <div className="item-meta">
                  {x.calidad && <span className="tenue">Calidad {textoCalidad(x.calidad).toLowerCase()}</span>}
                  {x.tamanoMB ? <span className="tenue mono">{x.tamanoMB} MB</span> : null}
                </div>
                {progreso !== undefined && (
                  <BarraProgreso p={{ id: x.id, downloadedBytes: progreso * (x.tamanoMB ?? 60) * 1e6, totalBytes: (x.tamanoMB ?? 60) * 1e6, done: false }} />
                )}
              </div>
              {progreso !== undefined ? (
                <span className="tenue">Descargando…</span>
              ) : borrando === x.id ? (
                <div className="confirmar-borrado">
                  <span>¿Borrar la voz?</span>
                  <button type="button" className="boton fantasma pequeno" onClick={() => setBorrando(null)}>
                    Cancelar
                  </button>
                  <button type="button" className="boton peligro pequeno" onClick={() => void borrar(x)}>
                    Borrar
                  </button>
                </div>
              ) : instalada ? (
                <>
                  {enUso ? (
                    <span className="insignia ok">
                      <IconoCheck tam={12} /> En uso
                    </span>
                  ) : (
                    <button type="button" className="boton secundario pequeno" onClick={() => onUsar(x.id)}>
                      Usar
                    </button>
                  )}
                  <button type="button" className="boton-icono" title="Borrar la voz" aria-label={`Borrar la voz ${x.nombre}`} disabled={!n.borrar} onClick={() => setBorrando(x.id)}>
                    <IconoPapelera tam={16} />
                  </button>
                </>
              ) : (
                <button type="button" className="boton secundario pequeno" disabled={!n.descargar || !!descargando} onClick={() => void descargar(x)}>
                  <IconoDescargar tam={14} /> Descargar
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

const WHISPER = [
  { valor: 'onnx-community/whisper-tiny', texto: 'Tiny · 40 MB · rápido, pero se equivoca mucho' },
  { valor: 'onnx-community/whisper-base', texto: 'Base · 75 MB · recomendado' },
  { valor: 'onnx-community/whisper-small', texto: 'Small · 250 MB · el más preciso (más lento)' }
]

/** Calibrar el micrófono: mide el ruido y una frase dicha desde donde sueles hablar. */
function CalibrarMicrofono({ alCalibrar }: { alCalibrar(sensibilidad: number): void }): React.JSX.Element | null {
  const { voz, notificar } = useZenpas()
  const [estado, setEstado] = useState<'listo' | 'escuchando'>('listo')
  const [resultado, setResultado] = useState<string | null>(null)
  if (!voz.calibrarMicrofono) return null
  const calibrar = async (): Promise<void> => {
    setEstado('escuchando')
    setResultado(null)
    try {
      const r = await voz.calibrarMicrofono!()
      alCalibrar(r.sensibilidad)
      const lejos = r.vozDb < -35
      setResultado(
        `Tu voz llega a ${r.vozDb.toFixed(0)} dB con ${r.pisoDb.toFixed(0)} dB de fondo. Sensibilidad ajustada al ${Math.round(r.sensibilidad * 100)} %.` +
          (lejos ? ' Llega baja: Zenpas la subirá antes de entenderla.' : '')
      )
      notificar('exito', 'Micrófono calibrado', `Sensibilidad al ${Math.round(r.sensibilidad * 100)} %.`)
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') notificar('error', 'No se pudo calibrar', String((e as Error)?.message ?? e))
    } finally {
      setEstado('listo')
    }
  }
  return (
    <div className="calibrar-micro">
      <button type="button" className="boton secundario pequeno" disabled={estado === 'escuchando'} onClick={() => void calibrar()}>
        <IconoMicro tam={15} /> {estado === 'escuchando' ? 'Escuchando…' : 'Calibrar micrófono'}
      </button>
      <span className="tenue">
        {estado === 'escuchando'
          ? 'Desde donde sueles hablar, di con voz normal: «Zenpas, ¿qué hora es?»'
          : (resultado ?? 'Ajusta la sensibilidad a tu voz y tu distancia. Si hablas lejos del equipo, hazlo desde ahí.')}
      </span>
    </div>
  )
}

export function AjustesVoz(): React.JSX.Element {
  const { settings, actualizar, voz, notificar } = useZenpas()
  const v = settings.voice
  const cambiar = (patch: Partial<VoiceSettings>): void => void actualizar({ voice: { ...v, ...patch } })
  const [claveEleven, setClaveEleven] = useState('')
  const [hayEleven, setHayEleven] = useState(false)
  const [claveAzure, setClaveAzure] = useState('')
  const [hayAzure, setHayAzure] = useState(false)
  const [claveGoogle, setClaveGoogle] = useState('')
  const [hayGoogle, setHayGoogle] = useState(false)
  const hayGemini = Boolean(settings.providers.find((p) => p.id === 'gemini')?.hasApiKey)
  const [probando, setProbando] = useState(false)

  useEffect(() => {
    void window.zenpas.settings.hasSecret('elevenlabs').then(setHayEleven)
    void window.zenpas.settings.hasSecret('azure-speech').then(setHayAzure)
    void window.zenpas.settings.hasSecret('google-tts').then(setHayGoogle)
  }, [])

  const probarVoz = async (): Promise<void> => {
    setProbando(true)
    try {
      const nombre = settings.userName ? `, ${settings.userName}` : ''
      await voz.hablar(`Hola${nombre}. Soy ${settings.assistantName}, y así sueno con estos ajustes.`)
    } catch (e) {
      notificar('error', 'No se pudo reproducir la voz', String(e))
    } finally {
      setProbando(false)
    }
  }

  const guardarEleven = async (): Promise<void> => {
    await window.zenpas.settings.setSecret('elevenlabs', claveEleven.trim())
    setClaveEleven('')
    setHayEleven(true)
    notificar('exito', 'Clave de ElevenLabs guardada')
  }

  const guardarGoogle = async (): Promise<void> => {
    await window.zenpas.settings.setSecret('google-tts', claveGoogle.trim())
    setClaveGoogle('')
    setHayGoogle(true)
    notificar('exito', 'Clave de Google guardada', 'Pulsa «Probar voz» para oírla.')
  }

  const guardarAzure = async (): Promise<void> => {
    await window.zenpas.settings.setSecret('azure-speech', claveAzure.trim())
    setClaveAzure('')
    setHayAzure(true)
    notificar('exito', 'Clave de Azure guardada', 'Pulsa «Probar voz» para oírla.')
  }

  const voces = voz.voces.length ? voz.voces : [{ id: '', nombre: 'Voz predeterminada del sistema', idioma: '' }]

  return (
    <>
      <Seccion titulo="Activación" descripcion="Cómo empieza Zenpas a escucharte.">
        <Fila titulo="Palabra de activación" descripcion="Escucha en segundo plano y se activa al oír alguna de estas palabras. El audio no sale de tu equipo.">
          <Interruptor activo={v.wakeWordEnabled} onCambiar={(x) => cambiar({ wakeWordEnabled: x })} etiqueta="Palabra de activación" />
        </Fila>
        {v.wakeWordEnabled && (
          <Fila
            titulo="Lo último que oí"
            descripcion={
              voz.ultimaFrase
                ? `«${voz.ultimaFrase.texto}» → ${voz.ultimaFrase.accion === 'ignorar' ? 'no era la palabra' : 'palabra reconocida'}`
                : 'Di «Zenpas» y mira aquí qué entiende. Si nunca acierta, usa el modelo Whisper Base o Small, o añade una palabra más fácil como «jarvis».'
            }
          >
            <span className={`insignia ${voz.ultimaFrase && voz.ultimaFrase.accion !== 'ignorar' ? 'ok' : ''}`}>
              {voz.ultimaFrase ? formatoHora(voz.ultimaFrase.ts, settings.timeFormat, true) : 'Esperando'}
            </span>
          </Fila>
        )}
        {v.wakeWordEnabled && (
          <Fila titulo="Palabras" descripcion="Separadas por comas.">
            <CampoTexto
              valor={v.wakeWords.join(', ')}
              onGuardar={(x) => cambiar({ wakeWords: x.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean) })}
              ancho={300}
              etiqueta="Palabras de activación"
            />
          </Fila>
        )}
        <Fila
          titulo="Sensibilidad del micrófono"
          apilada
          descripcion="Habla con normalidad: la barra debe pasar la marca cuando hablas y quedarse por debajo en silencio. Se calibra sola cada vez que dices «Zenpas» y la voz lejana se nivela antes de entenderla."
        >
          <div className="sensibilidad">
            <IconoMicro tam={18} />
            <MedidorNivel nivelRef={voz.nivelRef} umbral={v.vadSensitivity} />
            <Deslizador valor={v.vadSensitivity} min={0.05} max={0.95} paso={0.05} onCambiar={(x) => cambiar({ vadSensitivity: x })} formato={(x) => `${Math.round(x * 100)} %`} etiqueta="Sensibilidad" />
          </div>
          <CalibrarMicrofono alCalibrar={(x) => cambiar({ vadSensitivity: Math.min(0.95, Math.max(0.05, x)) })} />
        </Fila>
      </Seccion>

      <SeccionHuellaVoz />

      <Seccion titulo="Reconocimiento de voz" descripcion="Convierte lo que dices en texto.">
        <Fila titulo="Motor">
          <Segmentado<SttEngine>
            etiqueta="Motor de reconocimiento"
            valor={v.sttEngine}
            onCambiar={(x) => cambiar({ sttEngine: x })}
            opciones={[
              { valor: 'whisper-local', texto: 'Whisper local' },
              { valor: 'openai-whisper', texto: 'OpenAI' },
              { valor: 'groq-whisper', texto: 'Groq' }
            ]}
          />
        </Fila>
        {v.sttEngine === 'whisper-local' ? (
          <Fila titulo="Modelo Whisper" descripcion={voz.estado === 'cargando' ? `Cargando modelo… ${Math.round(voz.cargaModelo * 100)} %` : v.whisperModel.endsWith('whisper-tiny') ? 'Tiny se equivoca mucho y casi nunca reconoce «Zenpas». Usa Base o Small.' : 'Se descarga una vez y funciona sin conexión.'}>
            <Selector valor={v.whisperModel} opciones={WHISPER} onCambiar={(x) => cambiar({ whisperModel: x })} etiqueta="Modelo Whisper" />
          </Fila>
        ) : (
          <p className="nota">Usa la clave guardada en Cerebro para {v.sttEngine === 'openai-whisper' ? 'OpenAI' : 'Groq'}. El audio se envía a sus servidores.</p>
        )}
      </Seccion>

      <Seccion
        titulo="Voz del asistente"
        acciones={
          <button type="button" className="boton secundario" onClick={() => void probarVoz()} disabled={probando}>
            <IconoAltavoz tam={16} /> {probando ? 'Hablando…' : 'Probar voz'}
          </button>
        }
      >
        <Fila titulo="Leer respuestas en voz alta">
          <Interruptor activo={v.speakResponses} onCambiar={(x) => cambiar({ speakResponses: x })} etiqueta="Leer respuestas en voz alta" />
        </Fila>
        <Fila titulo="Subtítulos" descripcion="Muestra en la pantalla de inicio lo que dices y lo que responde. Apágalo si prefieres que solo hable.">
          <Interruptor activo={v.showSubtitles !== false} onCambiar={(x) => cambiar({ showSubtitles: x })} etiqueta="Subtítulos" />
        </Fila>
        <Fila titulo="Conversación seguida" descripcion="Después de responder sigue escuchando unos segundos: puedes contestar sin decir «Zenpas» otra vez.">
          <Interruptor activo={v.followUp !== false} onCambiar={(x) => cambiar({ followUp: x })} etiqueta="Conversación seguida" />
        </Fila>
        <Fila titulo="Bajar la música mientras te escucho" descripcion="Al decir «Zenpas», la música baja un momento para entenderte mejor y vuelve a su volumen al terminar.">
          <Interruptor activo={v.duckMedia !== false} onCambiar={(x) => cambiar({ duckMedia: x })} etiqueta="Bajar la música mientras te escucho" />
        </Fila>
        <Fila titulo="Si susurro, responde bajito" descripcion="Cuando le hablas en voz baja (por ejemplo de noche), Zenpas te contesta también en voz baja.">
          <Interruptor activo={v.whisperReply !== false} onCambiar={(x) => cambiar({ whisperReply: x })} etiqueta="Si susurro, responde bajito" />
        </Fila>
        <Fila titulo="Motor de voz" apilada>
          <div className="opciones-tarjeta motores-voz" role="radiogroup" aria-label="Motor de voz">
            {MOTORES.map((m) => (
              <button
                key={m.valor}
                type="button"
                role="radio"
                aria-checked={v.ttsEngine === m.valor}
                className={`opcion-tarjeta ${v.ttsEngine === m.valor ? 'activa' : ''} ${m.recomendado ? 'recomendada' : ''}`}
                onClick={() => cambiar({ ttsEngine: m.valor })}
              >
                <span className="opcion-marca">{v.ttsEngine === m.valor && <IconoCheck tam={12} />}</span>
                <strong>{m.titulo}</strong>
                <span>{m.texto}</span>
                {m.recomendado && <span className="insignia acento">Recomendado</span>}
              </button>
            ))}
          </div>
        </Fila>
        {v.ttsEngine === 'neural-local' && (
          <Fila titulo="Voz neural" apilada descripcion="Voces Piper que suenan como una persona y funcionan sin conexión. Descarga la que más te guste.">
            <ListaVocesNeurales seleccionada={v.neuralVoice} onUsar={(neuralVoice) => cambiar({ neuralVoice })} />
          </Fila>
        )}
        {v.ttsEngine === 'sistema' && (
          <Fila titulo="Voz" descripcion="Las voces «Natural» de Windows suenan mucho mejor.">
            <Selector
              valor={v.ttsVoice}
              opciones={[{ valor: '', texto: 'Automática' }, ...voces.filter((x) => x.id).map((x) => ({ valor: x.id, texto: `${x.nombre}${x.idioma ? ` (${x.idioma})` : ''}` }))]}
              onCambiar={(x) => cambiar({ ttsVoice: x })}
              etiqueta="Voz del sistema"
            />
          </Fila>
        )}
        {v.ttsEngine === 'gemini' && (
          <>
            <Fila
              titulo="Clave de Gemini"
              descripcion={
                hayGemini
                  ? 'Se usa la clave que ya guardaste en Cerebro › Google Gemini.'
                  : 'Crea una clave gratis en aistudio.google.com y guárdala en Ajustes › Cerebro › Google Gemini.'
              }
            >
              <span className={`insignia ${hayGemini ? 'acento' : ''}`}>{hayGemini ? 'Lista' : 'Falta'}</span>
            </Fila>
            <Fila titulo="Voz" descripcion="Cada frase lleva su tono: alegre al saludar, suave al disculparse, curiosa al preguntar.">
              <Selector valor={v.geminiVoice ?? 'Charon'} opciones={VOCES_GEMINI} onCambiar={(x) => cambiar({ geminiVoice: x })} etiqueta="Voz de Gemini" />
            </Fila>
          </>
        )}
        {v.ttsEngine === 'google' && (
          <>
            <Fila
              titulo="Clave de Google Cloud"
              descripcion={
                hayGoogle
                  ? '•••• guardada y cifrada en este equipo.'
                  : hayGemini
                    ? 'Se probará tu clave de Gemini (debe tener activada «Cloud Text-to-Speech API»). También puedes pegar otra.'
                    : 'Activa «Cloud Text-to-Speech API» en console.cloud.google.com y crea una clave. Se cifra en este equipo.'
              }
            >
              <div className="campo-linea">
                <input className="entrada mono" type="password" autoComplete="off" placeholder={hayGoogle ? 'Reemplazar clave' : 'Pega tu clave'} value={claveGoogle} onChange={(e) => setClaveGoogle(e.target.value)} aria-label="Clave de Google Cloud" />
                <button type="button" className="boton primario" disabled={!claveGoogle.trim()} onClick={() => void guardarGoogle()}>
                  <IconoLlave tam={15} /> Guardar
                </button>
              </div>
            </Fila>
            <Fila titulo="Voz">
              <Selector valor={v.googleVoice ?? 'es-US-Chirp3-HD-Charon'} opciones={VOCES_GOOGLE} onCambiar={(x) => cambiar({ googleVoice: x })} etiqueta="Voz de Google" />
            </Fila>
          </>
        )}
        {v.ttsEngine === 'azure' && (
          <>
            <Fila
              titulo="Clave de Azure AI Speech"
              descripcion={
                hayAzure
                  ? '•••• guardada y cifrada en este equipo.'
                  : 'Crea gratis un recurso «Speech» en portal.azure.com (plan F0) y copia aquí su clave. Se cifra en este equipo.'
              }
            >
              <div className="campo-linea">
                <input className="entrada mono" type="password" autoComplete="off" placeholder={hayAzure ? 'Reemplazar clave' : 'Pega tu clave'} value={claveAzure} onChange={(e) => setClaveAzure(e.target.value)} aria-label="Clave de Azure AI Speech" />
                <button type="button" className="boton primario" disabled={!claveAzure.trim()} onClick={() => void guardarAzure()}>
                  <IconoLlave tam={15} /> Guardar
                </button>
              </div>
            </Fila>
            <Fila titulo="Región" descripcion="La del recurso de Azure, por ejemplo eastus o westeurope.">
              <CampoTexto valor={v.azureRegion ?? 'eastus'} onGuardar={(x) => cambiar({ azureRegion: x.trim().toLowerCase() })} mono ancho={180} etiqueta="Región de Azure" />
            </Fila>
            <Fila titulo="Voz">
              <Selector valor={v.azureVoice ?? 'es-CO-SalomeNeural'} opciones={VOCES_AZURE} onCambiar={(x) => cambiar({ azureVoice: x })} etiqueta="Voz de Azure" />
            </Fila>
          </>
        )}
        {v.ttsEngine === 'elevenlabs' && (
          <>
            <Fila titulo="Clave de ElevenLabs" descripcion={hayEleven ? '•••• guardada y cifrada en este equipo.' : 'Se cifra en este equipo.'}>
              <div className="campo-linea">
                <input className="entrada mono" type="password" autoComplete="off" placeholder={hayEleven ? 'Reemplazar clave' : 'Pega tu clave'} value={claveEleven} onChange={(e) => setClaveEleven(e.target.value)} aria-label="Clave de ElevenLabs" />
                <button type="button" className="boton primario" disabled={!claveEleven.trim()} onClick={() => void guardarEleven()}>
                  <IconoLlave tam={15} /> Guardar
                </button>
              </div>
            </Fila>
            <VocesElevenLabs v={v} cambiar={cambiar} hayClave={hayEleven} />
          </>
        )}
        {v.ttsEngine === 'propio' && <MotoresPropios v={v} cambiar={cambiar} />}
        {v.ttsEngine === 'openai' && (
          <Fila titulo="Voz de OpenAI">
            <Selector
              valor={v.ttsVoice || 'alloy'}
              opciones={['alloy', 'echo', 'fable', 'nova', 'onyx', 'shimmer'].map((x) => ({ valor: x, texto: x.charAt(0).toUpperCase() + x.slice(1) }))}
              onCambiar={(x) => cambiar({ ttsVoice: x })}
              etiqueta="Voz de OpenAI"
            />
          </Fila>
        )}
        <Fila titulo="Velocidad">
          <Deslizador valor={v.ttsRate} min={0.6} max={1.8} paso={0.05} onCambiar={(x) => cambiar({ ttsRate: x })} formato={(x) => `${x.toFixed(2)}×`} etiqueta="Velocidad" />
        </Fila>
        <Fila titulo="Tono">
          <Deslizador valor={v.ttsPitch} min={0.5} max={1.5} paso={0.05} onCambiar={(x) => cambiar({ ttsPitch: x })} formato={(x) => x.toFixed(2)} etiqueta="Tono" />
        </Fila>
      </Seccion>
    </>
  )
}
