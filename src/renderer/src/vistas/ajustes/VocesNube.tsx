/**
 * Elegir voz de ElevenLabs sin salir de Zenpas (tus voces + biblioteca pública por idioma) y
 * añadir motores de voz propios con la API de voz de OpenAI.
 */
import { useEffect, useRef, useState } from "react";
import { VOCES_PREDETERMINADAS_ELEVENLABS } from "@shared/vocesElevenLabs";
import type { MotorTtsPropio, VoiceSettings, VozCatalogo } from "@shared/types";
import { useZenpas } from "../../estado/ZenpasContexto";
import { CampoTexto, Fila, Selector } from "../../componentes/Controles";
import {
  IconoAltavoz,
  IconoCheck,
  IconoLlave,
  IconoPapelera,
} from "../../componentes/Iconos";

const IDIOMAS = [
  { valor: "es", texto: "Español" },
  { valor: "en", texto: "Inglés" },
  { valor: "pt", texto: "Portugués" },
  { valor: "fr", texto: "Francés" },
  { valor: "it", texto: "Italiano" },
  { valor: "de", texto: "Alemán" },
  { valor: "", texto: "Todos" },
];
const GENEROS = [
  { valor: "", texto: "Cualquiera" },
  { valor: "male", texto: "Hombre" },
  { valor: "female", texto: "Mujer" },
];
const TRADUCCION: Record<string, string> = {
  male: "hombre",
  female: "mujer",
  neutral: "neutra",
  young: "joven",
  middle_aged: "adulta",
  old: "mayor",
};
const t = (x?: string): string | undefined =>
  x ? (TRADUCCION[x] ?? x) : undefined;

/** mensaje de un error de IPC sin el prefijo técnico de Electron */
const mensajeIpc = (e: unknown): string =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/** reproduce la muestra de una voz (una a la vez) */
function useMuestras(): {
  sonando: string | null;
  escuchar(v: VozCatalogo): void;
} {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [sonando, setSonando] = useState<string | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  return {
    sonando,
    escuchar(v) {
      audio.current?.pause();
      if (sonando === v.id || !v.muestra) {
        setSonando(null);
        return;
      }
      setSonando(v.id);
      void window.zenpas.voice
        .voicePreview(v.muestra)
        .then((b) => {
          const url = URL.createObjectURL(
            new Blob([b], { type: "audio/mpeg" }),
          );
          const a = new Audio(url);
          audio.current = a;
          a.onended = () => {
            URL.revokeObjectURL(url);
            setSonando((s) => (s === v.id ? null : s));
          };
          return a.play();
        })
        .catch(() => setSonando(null));
    },
  };
}

function TarjetaVoz({
  v,
  activa,
  sonando,
  onEscuchar,
  onUsar,
  ocupada,
}: {
  v: VozCatalogo;
  activa: boolean;
  sonando: boolean;
  onEscuchar(): void;
  onUsar(): void;
  ocupada: boolean;
}): React.JSX.Element {
  const detalles = [t(v.genero), v.acento, t(v.estilo)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className={`voz-nube ${activa ? "activa" : ""}`}>
      <div className="voz-nube-texto">
        <div className="voz-nube-nombre">
          {v.nombre}
          {v.predeterminada && (
            <span className="etiqueta-mini">Predeterminada</span>
          )}
          {activa && <span className="etiqueta-mini ok">En uso</span>}
        </div>
        {(detalles || v.descripcion) && (
          <div className="voz-nube-detalle">
            {[detalles, v.descripcion].filter(Boolean).join(" — ")}
          </div>
        )}
      </div>
      <div className="voz-nube-acciones">
        {v.muestra && (
          <button
            type="button"
            className="boton secundario pequeno"
            onClick={onEscuchar}
            aria-label={`Escuchar ${v.nombre}`}
          >
            <IconoAltavoz tam={14} /> {sonando ? "Parar" : "Escuchar"}
          </button>
        )}
        <button
          type="button"
          className="boton primario pequeno"
          disabled={activa || ocupada}
          onClick={onUsar}
        >
          <IconoCheck tam={14} /> {activa ? "En uso" : "Usar"}
        </button>
      </div>
    </div>
  );
}

export function VocesElevenLabs({
  v,
  cambiar,
  hayClave,
}: {
  v: VoiceSettings;
  cambiar(p: Partial<VoiceSettings>): void;
  hayClave: boolean;
}): React.JSX.Element {
  const { notificar } = useZenpas();
  const { sonando, escuchar } = useMuestras();
  const [mias, setMias] = useState<VozCatalogo[] | null>(null);
  const [resultados, setResultados] = useState<VozCatalogo[] | null>(null);
  const [idioma, setIdioma] = useState(
    (v.language || "es").split(/[-_]/)[0] === "en" ? "en" : "es",
  );
  const [genero, setGenero] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupada, setOcupada] = useState(false);

  useEffect(() => {
    if (!hayClave) return;
    void window.zenpas.voice
      .elevenVoices()
      .then(setMias)
      // sin permiso para listar (o sin conexión): las predeterminadas sirven con cualquier clave
      .catch((e) => {
        setAviso(mensajeIpc(e));
        setMias(VOCES_PREDETERMINADAS_ELEVENLABS);
      });
  }, [hayClave]);

  const buscar = async (): Promise<void> => {
    setCargando(true);
    setError("");
    try {
      setResultados(
        await window.zenpas.voice.elevenSearch({ idioma, busqueda, genero }),
      );
    } catch (e) {
      setError(mensajeIpc(e));
    } finally {
      setCargando(false);
    }
  };

  const usar = async (x: VozCatalogo): Promise<void> => {
    setOcupada(true);
    try {
      const id =
        x.propia || !x.propietario
          ? x.id
          : await window.zenpas.voice.elevenAdd(x.propietario, x.id, x.nombre);
      cambiar({ ttsVoice: id });
      if (!x.propia)
        setMias((m) =>
          m && !m.some((y) => y.id === id)
            ? [{ ...x, id, propia: true }, ...m]
            : m,
        );
      notificar(
        "exito",
        `Voz ${x.nombre} elegida`,
        "Pulsa «Probar voz» para oírla.",
      );
    } catch (e) {
      notificar(
        "error",
        "No se pudo usar esa voz",
        mensajeIpc(e),
      );
    } finally {
      setOcupada(false);
    }
  };

  if (!hayClave)
    return (
      <Fila
        titulo="Voz"
        descripcion="Guarda tu clave para ver y buscar voces aquí mismo."
      >
        <span className="texto-tenue">—</span>
      </Fila>
    );

  return (
    <>
      <Fila
        titulo="Tus voces"
        descripcion="Las de tu cuenta, incluidas las predeterminadas de ElevenLabs."
        apilada
      >
        <div className="voces-nube">
          {aviso && <div className="texto-tenue">{aviso}</div>}
          {mias === null && !error && (
            <div className="texto-tenue">Cargando…</div>
          )}
          {mias?.map((x) => (
            <TarjetaVoz
              key={x.id}
              v={x}
              activa={v.ttsVoice === x.id}
              sonando={sonando === x.id}
              onEscuchar={() => escuchar(x)}
              onUsar={() => void usar(x)}
              ocupada={ocupada}
            />
          ))}
        </div>
      </Fila>
      <Fila
        titulo="Buscar más voces"
        descripcion="En la biblioteca de ElevenLabs, por idioma. Al elegir una se añade a tu cuenta (la cuenta gratuita no puede usarlas por API)."
        apilada
      >
        <div className="buscador-voces-bloque">
          <div className="buscador-voces">
            <Selector
              valor={idioma}
              opciones={IDIOMAS}
              onCambiar={setIdioma}
              etiqueta="Idioma"
            />
            <Selector
              valor={genero}
              opciones={GENEROS}
              onCambiar={setGenero}
              etiqueta="Género"
            />
            <input
              className="entrada"
              placeholder="Ej.: colombiano, grave, narrador"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void buscar()}
              aria-label="Buscar voces"
            />
            <button
              type="button"
              className="boton primario"
              onClick={() => void buscar()}
              disabled={cargando}
            >
              {cargando ? "Buscando…" : "Buscar"}
            </button>
          </div>
          {error && <div className="texto-error">{error}</div>}
          {resultados && (
            <div className="voces-nube">
              {resultados.length === 0 && (
                <div className="texto-tenue">
                  Sin resultados. Prueba con otras palabras o con «Todos» los
                  idiomas.
                </div>
              )}
              {resultados.map((x) => (
                <TarjetaVoz
                  key={x.id}
                  v={x}
                  activa={v.ttsVoice === x.id}
                  sonando={sonando === x.id}
                  onEscuchar={() => escuchar(x)}
                  onUsar={() => void usar(x)}
                  ocupada={ocupada}
                />
              ))}
            </div>
          )}
        </div>
      </Fila>
      <Fila
        titulo="Id de voz (avanzado)"
        descripcion="Si ya tienes el id de una voz, pégalo aquí."
      >
        <CampoTexto
          valor={v.ttsVoice}
          onGuardar={(x) => cambiar({ ttsVoice: x.trim() })}
          mono
          ancho={260}
          etiqueta="Id de voz de ElevenLabs"
        />
      </Fila>
    </>
  );
}

const nuevoId = (): string => Math.random().toString(36).slice(2, 10);

/** Motores de voz propios (API compatible con OpenAI). */
export function MotoresPropios({
  v,
  cambiar,
}: {
  v: VoiceSettings;
  cambiar(p: Partial<VoiceSettings>): void;
}): React.JSX.Element {
  const { notificar } = useZenpas();
  const motores = v.customTts ?? [];
  const actual = motores.find((m) => m.id === v.customTtsId) ?? motores[0];
  const [clave, setClave] = useState("");
  const [hayClave, setHayClave] = useState(false);
  useEffect(() => {
    if (actual)
      void window.zenpas.settings
        .hasSecret(`tts-propio:${actual.id}`)
        .then(setHayClave);
  }, [actual?.id]);

  const guardarMotor = (m: MotorTtsPropio): void =>
    cambiar({
      customTts: motores.map((x) => (x.id === m.id ? m : x)),
      customTtsId: m.id,
    });
  const anadir = (): void => {
    const m: MotorTtsPropio = {
      id: nuevoId(),
      nombre: `Motor ${motores.length + 1}`,
      baseUrl: "http://localhost:8880/v1",
      modelo: "kokoro",
      voz: "ef_dora",
    };
    cambiar({ customTts: [...motores, m], customTtsId: m.id });
  };
  const quitar = (id: string): void => {
    const resto = motores.filter((x) => x.id !== id);
    cambiar({
      customTts: resto,
      customTtsId: resto[0]?.id,
      ...(resto.length ? {} : { ttsEngine: "neural-local" as const }),
    });
  };

  return (
    <>
      <Fila
        titulo="Tus motores"
        descripcion="Cualquier servicio con la API de voz de OpenAI: Kokoro-FastAPI, LocalAI, openedai-speech, Chatterbox… en tu equipo o en la nube."
      >
        <div className="campo-linea">
          {motores.length > 0 && (
            <Selector
              valor={actual?.id ?? ""}
              opciones={motores.map((m) => ({ valor: m.id, texto: m.nombre }))}
              onCambiar={(id) => cambiar({ customTtsId: id })}
              etiqueta="Motor propio"
            />
          )}
          <button type="button" className="boton secundario" onClick={anadir}>
            Añadir motor
          </button>
        </div>
      </Fila>
      {actual && (
        <>
          <Fila titulo="Nombre">
            <CampoTexto
              valor={actual.nombre}
              onGuardar={(x) =>
                guardarMotor({ ...actual, nombre: x.trim() || actual.nombre })
              }
              ancho={260}
              etiqueta="Nombre del motor"
            />
          </Fila>
          <Fila
            titulo="Dirección"
            descripcion="Hasta /v1; Zenpas llama a /audio/speech."
          >
            <CampoTexto
              valor={actual.baseUrl}
              onGuardar={(x) => guardarMotor({ ...actual, baseUrl: x.trim() })}
              mono
              ancho={300}
              etiqueta="Dirección del motor"
            />
          </Fila>
          <Fila titulo="Modelo">
            <CampoTexto
              valor={actual.modelo}
              onGuardar={(x) => guardarMotor({ ...actual, modelo: x.trim() })}
              mono
              ancho={220}
              etiqueta="Modelo del motor"
            />
          </Fila>
          <Fila titulo="Voz">
            <CampoTexto
              valor={actual.voz}
              onGuardar={(x) => guardarMotor({ ...actual, voz: x.trim() })}
              mono
              ancho={220}
              etiqueta="Voz del motor"
            />
          </Fila>
          <Fila
            titulo="Clave (opcional)"
            descripcion={
              hayClave
                ? "•••• guardada y cifrada en este equipo."
                : "Solo si el servicio la pide. Se cifra en este equipo."
            }
          >
            <div className="campo-linea">
              <input
                className="entrada mono"
                type="password"
                autoComplete="off"
                placeholder={hayClave ? "Reemplazar clave" : "Pega la clave"}
                value={clave}
                onChange={(e) => setClave(e.target.value)}
                aria-label="Clave del motor propio"
              />
              <button
                type="button"
                className="boton primario"
                disabled={!clave.trim()}
                onClick={() =>
                  void window.zenpas.settings
                    .setSecret(`tts-propio:${actual.id}`, clave.trim())
                    .then(() => {
                      setClave("");
                      setHayClave(true);
                      notificar(
                        "exito",
                        "Clave guardada",
                        "Pulsa «Probar voz» para oírla.",
                      );
                    })
                }
              >
                <IconoLlave tam={15} /> Guardar
              </button>
              <button
                type="button"
                className="boton secundario"
                onClick={() => quitar(actual.id)}
                aria-label="Quitar este motor"
              >
                <IconoPapelera tam={15} /> Quitar
              </button>
            </div>
          </Fila>
        </>
      )}
    </>
  );
}
