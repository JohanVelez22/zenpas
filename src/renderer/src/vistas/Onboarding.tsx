/** Bienvenida de primera vez: nombre, cerebro, micrófono y voz. Se puede saltar en cualquier momento. */
import { useState } from 'react'
import { useZenpas } from '../estado/ZenpasContexto'
import { Orbe } from '../orbe/Orbe'
import { Interruptor, MedidorNivel } from '../componentes/Controles'
import { IconoAltavoz, IconoCerrar, IconoCheck, IconoChip, IconoLlave, IconoMinimizar, IconoRed } from '../componentes/Iconos'
import { ModelosVision } from '../componentes/ModelosVision'
import { camposNeurales, VOCES_NEURALES_SUGERIDAS, vozInstalada } from '../estado/vozNeural'
import { BarraProgreso, modeloRecomendado, useMotorLocal } from './ajustes/MotorLocal'
import { parametros } from '../mock/zenpasMock'
import { formatoAtajo } from './Inicio'

const PASOS = ['Bienvenida', 'Cerebro', 'Voz', 'Visión', 'Listo']

type Eleccion = 'local' | 'ollama' | 'openrouter' | null

export function Onboarding(): React.JSX.Element {
  const { settings, actualizar, info, voz, esMock, notificar, recargarAjustes } = useZenpas()
  const [paso, setPaso] = useState(() => (esMock ? Number(parametros.get('paso') ?? 0) : 0))
  const [nombre, setNombre] = useState(settings.userName)
  const [eleccion, setEleccion] = useState<Eleccion>(() => (esMock && parametros.get('paso') ? 'local' : null))
  const [claveOR, setClaveOR] = useState('')
  const [probandoVoz, setProbandoVoz] = useState(false)
  const motor = useMotorLocal()
  const reco = modeloRecomendado(motor.catalogo, info?.totalRamGB)
  const recoInstalado = reco && motor.instalados.find((x) => x.id === reco.id)
  const recoProgreso = reco && motor.progreso[reco.id]

  const neural = camposNeurales(voz)
  const vozNeural = neural.voces.find((x) => x.id === settings.voice.neuralVoice) ?? VOCES_NEURALES_SUGERIDAS[0]
  const neuralLista = vozInstalada(vozNeural)
  const [descargandoVoz, setDescargandoVoz] = useState(false)
  const progresoVoz = descargandoVoz ? (neural.progreso(vozNeural.id) ?? 0) : neural.cargaEsGlobal ? undefined : neural.progreso(vozNeural.id)
  const elegirMotorVoz = (motor: 'neural-local' | 'sistema'): void => {
    void actualizar({ voice: { ...settings.voice, ttsEngine: motor } })
    if (motor === 'neural-local' && !neuralLista && neural.descargar && !descargandoVoz) {
      setDescargandoVoz(true)
      neural
        .descargar(vozNeural.id)
        .catch((e) => notificar('error', 'No se pudo descargar la voz', String((e as Error)?.message ?? e)))
        .finally(() => setDescargandoVoz(false))
    }
  }

  const terminar = (): void => void actualizar({ onboardingDone: true, userName: nombre.trim() || settings.userName })

  const elegirLocal = (): void => {
    setEleccion('local')
    if (!reco) return
    if (recoInstalado) void motor.usar(reco.id)
    else if (!recoProgreso) motor.descargar(reco.id)
    void actualizar({ activeProviderId: settings.providers.find((p) => p.kind === 'local')?.id ?? 'local' })
  }
  const elegirOllama = (): void => {
    setEleccion('ollama')
    void actualizar({ activeProviderId: settings.providers.find((p) => p.kind === 'ollama')?.id ?? 'ollama' })
  }
  const guardarOR = async (): Promise<void> => {
    const p = settings.providers.find((x) => x.kind === 'openrouter')
    if (!p || !claveOR.trim()) return
    await window.zenpas.settings.setApiKey(p.id, claveOR.trim())
    await actualizar({ activeProviderId: p.id })
    await recargarAjustes()
    setClaveOR('')
    setEleccion('openrouter')
    notificar('exito', 'Clave de OpenRouter guardada')
  }

  const nombreAsistente = settings.assistantName || 'Zenpas'
  const estadoOrbe = paso === 2 ? 'escuchando' : paso === 4 ? 'hablando' : paso === 3 ? 'pensando' : paso === 1 ? 'pensando' : 'reposo'

  return (
    <div className="onboarding" role="dialog" aria-modal="true" aria-label="Bienvenida a Zenpas">
      <header className="onb-cabecera">
        <ol className="onb-pasos" aria-label="Progreso">
          {PASOS.map((p, i) => (
            <li key={p} className={i === paso ? 'actual' : i < paso ? 'hecho' : ''} aria-current={i === paso ? 'step' : undefined}>
              <span className="onb-num mono">{i < paso ? <IconoCheck tam={12} /> : i + 1}</span>
              {p}
            </li>
          ))}
        </ol>
        <div className="onb-ventana">
          <button type="button" className="boton fantasma" onClick={terminar}>
            Saltar
          </button>
          <button type="button" className="boton-ventana" aria-label="Minimizar" title="Minimizar" onClick={() => window.zenpas.window.minimize()}>
            <IconoMinimizar tam={15} />
          </button>
          <button type="button" className="boton-ventana cerrar" aria-label="Ocultar en la bandeja" title="Ocultar" onClick={() => window.zenpas.window.hide()}>
            <IconoCerrar tam={15} />
          </button>
        </div>
      </header>

      <div className="onb-cuerpo">
        <div className="onb-orbe">
          <Orbe estado={estadoOrbe} acento={settings.theme.accent} estilo={settings.theme.orbStyle} nivelRef={voz.nivelRef} radio={0.24} />
        </div>
        <div className="onb-panel" key={paso}>
          {paso === 0 && (
            <>
              <h1 className="onb-titulo">Hola, soy {nombreAsistente}.</h1>
              <p className="onb-texto">
                Tu asistente de voz para Windows. Abro aplicaciones, busco información, controlo tu equipo y recuerdo lo que te importa. Configurarme lleva un minuto.
              </p>
              <label className="campo">
                <span className="campo-etiqueta">¿Cómo te llamas?</span>
                <input
                  className="entrada grande"
                  value={nombre}
                  autoFocus
                  onChange={(e) => setNombre(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && setPaso(1)}
                  placeholder="Tu nombre"
                />
              </label>
              <div className="onb-botones">
                <button type="button" className="boton primario grande" onClick={() => setPaso(1)}>
                  Empezar
                </button>
              </div>
            </>
          )}

          {paso === 1 && (
            <>
              <h1 className="onb-titulo">Elige mi cerebro</h1>
              <p className="onb-texto">Puedo pensar en tu propio equipo, sin internet, o usar un servicio en la nube. Podrás cambiarlo en Ajustes.</p>
              <div className="onb-opciones">
                <button type="button" className={`onb-opcion ${eleccion === 'local' ? 'activa' : ''}`} onClick={elegirLocal}>
                  <IconoChip tam={24} />
                  <span className="onb-opcion-texto">
                    <strong>
                      Motor incluido <span className="insignia acento">Recomendado</span>
                    </strong>
                    <span>
                      {reco ? `${reco.name} · ${reco.sizeGB.toFixed(1)} GB. Privado y sin conexión, elegido para tus ${info?.totalRamGB.toFixed(0) ?? '?'} GB de RAM.` : 'Privado y sin conexión.'}
                    </span>
                    {recoProgreso && !recoProgreso.done && <BarraProgreso p={recoProgreso} />}
                    {recoInstalado && <span className="texto-ok">Descargado y listo.</span>}
                  </span>
                </button>
                {info?.ollamaDetected && (
                  <button type="button" className={`onb-opcion ${eleccion === 'ollama' ? 'activa' : ''}`} onClick={elegirOllama}>
                    <IconoRed tam={24} />
                    <span className="onb-opcion-texto">
                      <strong>
                        Ollama <span className="insignia ok">Detectado</span>
                      </strong>
                      <span>Usa los modelos que ya tienes instalados en Ollama.</span>
                    </span>
                  </button>
                )}
                <div className={`onb-opcion ${eleccion === 'openrouter' ? 'activa' : ''}`}>
                  <IconoLlave tam={24} />
                  <span className="onb-opcion-texto">
                    <strong>OpenRouter</strong>
                    <span>Modelos potentes en la nube, varios gratis. Crea una clave en openrouter.ai.</span>
                    <span className="campo-linea">
                      <input
                        className="entrada mono"
                        type="password"
                        placeholder="sk-or-…"
                        value={claveOR}
                        onChange={(e) => setClaveOR(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && void guardarOR()}
                        aria-label="Clave de OpenRouter"
                      />
                      <button type="button" className="boton secundario" disabled={!claveOR.trim()} onClick={() => void guardarOR()}>
                        Guardar
                      </button>
                    </span>
                  </span>
                </div>
              </div>
              <div className="onb-botones">
                <button type="button" className="boton fantasma" onClick={() => setPaso(0)}>
                  Atrás
                </button>
                <button type="button" className="boton primario grande" onClick={() => setPaso(2)}>
                  {eleccion ? 'Continuar' : 'Decidir más tarde'}
                </button>
              </div>
            </>
          )}

          {paso === 2 && (
            <>
              <h1 className="onb-titulo">Probemos tu voz</h1>
              <p className="onb-texto">Di algo en voz alta. La barra debe moverse cuando hablas.</p>
              <div className="onb-micro">
                <MedidorNivel nivelRef={voz.nivelRef} umbral={settings.voice.vadSensitivity} />
              </div>
              <div className="onb-voces" role="radiogroup" aria-label="Cómo quieres que suene">
                <button
                  type="button"
                  role="radio"
                  aria-checked={settings.voice.ttsEngine === 'neural-local'}
                  className={`onb-opcion compacta ${settings.voice.ttsEngine === 'neural-local' ? 'activa' : ''}`}
                  onClick={() => elegirMotorVoz('neural-local')}
                >
                  <IconoAltavoz tam={22} />
                  <span className="onb-opcion-texto">
                    <strong>
                      Voz neural <span className="insignia acento">Recomendada</span>
                    </strong>
                    <span>Natural y sin internet. {vozNeural.tamanoMB ? `${vozNeural.tamanoMB} MB, ` : ''}se descarga una vez.</span>
                    {progresoVoz !== undefined && (
                      <BarraProgreso p={{ id: vozNeural.id, downloadedBytes: progresoVoz * (vozNeural.tamanoMB ?? 60) * 1e6, totalBytes: (vozNeural.tamanoMB ?? 60) * 1e6, done: false }} />
                    )}
                    {neuralLista && settings.voice.ttsEngine === 'neural-local' && <span className="texto-ok">Descargada y lista.</span>}
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={settings.voice.ttsEngine === 'sistema'}
                  className={`onb-opcion compacta ${settings.voice.ttsEngine === 'sistema' ? 'activa' : ''}`}
                  onClick={() => elegirMotorVoz('sistema')}
                >
                  <IconoChip tam={22} />
                  <span className="onb-opcion-texto">
                    <strong>Voz de Windows</strong>
                    <span>Al instante, algo más robótica.</span>
                  </span>
                </button>
              </div>
              <div className="onb-fila">
                <div>
                  <strong>Activar con la voz</strong>
                  <p className="tenue">Di «{settings.voice.wakeWords[0] ?? 'zenpas'}» para llamarme sin tocar nada.</p>
                </div>
                <Interruptor
                  activo={settings.voice.wakeWordEnabled}
                  onCambiar={(v) => void actualizar({ voice: { ...settings.voice, wakeWordEnabled: v } })}
                  etiqueta="Activar con la voz"
                />
              </div>
              <div className="onb-fila">
                <div>
                  <strong>Leer las respuestas</strong>
                  <p className="tenue">Te respondo en voz alta además de por escrito.</p>
                </div>
                <Interruptor
                  activo={settings.voice.speakResponses}
                  onCambiar={(v) => void actualizar({ voice: { ...settings.voice, speakResponses: v } })}
                  etiqueta="Leer las respuestas"
                />
              </div>
              <div className="onb-botones">
                <button
                  type="button"
                  className="boton secundario"
                  disabled={probandoVoz}
                  onClick={async () => {
                    setProbandoVoz(true)
                    await voz.hablar(`Hola${nombre ? ` ${nombre}` : ''}, encantado de conocerte.`).catch(() => undefined)
                    setProbandoVoz(false)
                  }}
                >
                  <IconoAltavoz tam={16} /> Escuchar mi voz
                </button>
                <span className="espaciador" />
                <button type="button" className="boton fantasma" onClick={() => setPaso(1)}>
                  Atrás
                </button>
                <button type="button" className="boton primario grande" onClick={() => setPaso(3)}>
                  Continuar
                </button>
              </div>
            </>
          )}

          {paso === 3 && (
            <>
              <h1 className="onb-titulo">Enséñame a ver</h1>
              <p className="onb-texto">
                Con un modelo de visión puedo describir tu pantalla, leer textos y mirar por la cámara cuando me lo pidas. Te marco el que mejor va en este equipo.
              </p>
              {info?.ollamaDetected ? (
                <ModelosVision compacto />
              ) : (
                <p className="onb-texto tenue">
                  Para ver sin internet hace falta Ollama (ollama.com). También puedes usar una clave de Gemini u OpenAI más tarde en Ajustes › Visión.
                </p>
              )}
              <div className="onb-botones">
                <button type="button" className="boton fantasma" onClick={() => setPaso(2)}>
                  Atrás
                </button>
                <button type="button" className="boton primario grande" onClick={() => setPaso(4)}>
                  Continuar
                </button>
              </div>
            </>
          )}

          {paso === 4 && (
            <>
              <h1 className="onb-titulo">Todo listo{nombre ? `, ${nombre}` : ''}.</h1>
              <p className="onb-texto">Así me puedes llamar:</p>
              <ul className="onb-resumen">
                {settings.voice.wakeWordEnabled && (
                  <li>
                    Di <strong>«{settings.voice.wakeWords[0] ?? 'zenpas'}»</strong> y pídeme lo que necesites.
                  </li>
                )}
                <li>
                  Pulsa <kbd>{formatoAtajo(settings.voice.pushToTalkHotkey)}</kbd> para hablarme desde cualquier aplicación.
                </li>
                <li>
                  Pulsa <kbd>{formatoAtajo(settings.globalHotkey)}</kbd> para mostrar u ocultar esta ventana.
                </li>
                <li>Antes de hacer algo delicado en tu equipo, te pediré permiso.</li>
              </ul>
              <div className="onb-botones">
                <button type="button" className="boton fantasma" onClick={() => setPaso(3)}>
                  Atrás
                </button>
                <button type="button" className="boton primario grande" onClick={terminar}>
                  Empezar a usar {nombreAsistente}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
