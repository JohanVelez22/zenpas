/** Hoja de estilos de la web del celular: misma paleta HUD que la app de escritorio. */
export const ESTILO_CSS = `
:root {
  --acento: #38e1ff;
  --acento-rgb: 56 225 255;
  --fondo: #02060b;
  --superficie: rgb(9 20 32 / 0.72);
  --superficie-alta: rgb(16 32 48 / 0.78);
  --linea: rgb(130 190 235 / 0.12);
  --linea-fuerte: rgb(130 190 235 / 0.24);
  --texto: #dde9f3;
  --texto-2: #93a9bb;
  --texto-3: #5d7488;
  --violeta: #9a7bff;
  --ambar: #ffbf5e;
  --verde: #3dffa8;
  --rojo: #ff4d5e;
  --fuente: 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, Roboto, 'Helvetica Neue', Arial, sans-serif;
  --mono: 'Cascadia Mono', ui-monospace, 'SF Mono', 'Roboto Mono', 'DejaVu Sans Mono', monospace;
  --radio: 14px;
  color-scheme: dark;
  font-family: var(--fuente);
  font-size: 16px;
  line-height: 1.45;
  color: var(--texto);
  background: var(--fondo);
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: transparent;
}
*, *::before, *::after { box-sizing: border-box; }
html, body { height: 100%; margin: 0; overflow: hidden; overscroll-behavior: none; }
body {
  background:
    radial-gradient(120% 60% at 50% 0%, rgb(var(--acento-rgb) / 0.10), transparent 60%),
    radial-gradient(90% 50% at 50% 110%, rgb(154 123 255 / 0.08), transparent 70%),
    var(--fondo);
}
[hidden] { display: none !important; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; touch-action: manipulation; }
input { font: inherit; color: inherit; }
.fondo-rejilla {
  position: fixed; inset: 0; pointer-events: none; opacity: 0.35;
  background-image: linear-gradient(rgb(var(--acento-rgb) / 0.05) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--acento-rgb) / 0.05) 1px, transparent 1px);
  background-size: 28px 28px;
  -webkit-mask-image: radial-gradient(80% 50% at 50% 30%, #000, transparent);
  mask-image: radial-gradient(80% 50% at 50% 30%, #000, transparent);
}

/* ───── estructura ───── */
.app {
  position: relative; height: 100%; height: 100dvh; display: flex; flex-direction: column;
  padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
}
.barra { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px 4px 18px; }
.marca { display: flex; align-items: center; gap: 9px; font-family: var(--mono); font-size: 13px; letter-spacing: 0.32em; color: var(--texto); }
.marca small { font-size: 10px; letter-spacing: 0.12em; color: var(--texto-3); text-transform: uppercase; }
.punto { width: 8px; height: 8px; border-radius: 50%; background: var(--ambar); box-shadow: 0 0 10px var(--ambar); transition: background 200ms, box-shadow 200ms; }
.punto.ok { background: var(--verde); box-shadow: 0 0 10px var(--verde); }
.punto.mal { background: var(--rojo); box-shadow: 0 0 10px var(--rojo); }
.acciones { display: flex; gap: 4px; }
.icono { width: 40px; height: 40px; display: grid; place-items: center; border-radius: 12px; color: var(--texto-2); transition: background 150ms, color 150ms; }
.icono:active { background: var(--superficie-alta); }
.icono[aria-pressed='true'] { color: var(--acento); background: rgb(var(--acento-rgb) / 0.1); box-shadow: inset 0 0 0 1px rgb(var(--acento-rgb) / 0.3); }
.icono[aria-pressed='false'] .ondas { opacity: 0.25; }

.escena { display: grid; place-items: center; flex: 0 0 auto; height: 300px; transition: height 380ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.escena canvas { width: 280px; height: 280px; transition: width 380ms cubic-bezier(0.2, 0.7, 0.2, 1), height 380ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.app.con-chat .escena { height: 128px; }
.app.con-chat .escena canvas { width: 128px; height: 128px; }
.estado-texto { margin: -6px 0 6px; text-align: center; font-family: var(--mono); font-size: 11px; letter-spacing: 0.24em; text-transform: uppercase; color: var(--acento); opacity: 0.85; min-height: 16px; }
.app[data-estado='pensando'] .estado-texto { color: var(--violeta); }
.app[data-estado='ejecutando'] .estado-texto { color: var(--ambar); }
.app[data-estado='error'] .estado-texto { color: var(--rojo); }
.app[data-estado='escuchando'] .estado-texto { color: var(--verde); }

/* ───── chat ───── */
.chat { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 6px 14px 10px; display: flex; flex-direction: column; gap: 10px; -webkit-overflow-scrolling: touch; scroll-behavior: smooth; }
.vacio { margin: auto 8px; text-align: center; color: var(--texto-2); font-size: 14px; }
.vacio-titulo { margin: 0 0 4px; font-size: 20px; font-weight: 600; color: var(--texto); }
.vacio p { margin: 0; }
.msg { max-width: 86%; padding: 10px 13px; border-radius: var(--radio); font-size: 15px; white-space: pre-wrap; overflow-wrap: anywhere; animation: entrar 220ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.msg.usuario { align-self: flex-end; background: rgb(var(--acento-rgb) / 0.14); border: 1px solid rgb(var(--acento-rgb) / 0.28); border-bottom-right-radius: 4px; }
.msg.zenpas { align-self: flex-start; background: var(--superficie); border: 1px solid var(--linea); border-bottom-left-radius: 4px; -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); }
.msg.zenpas.escribiendo::after { content: ''; display: inline-block; width: 7px; height: 15px; margin-left: 3px; vertical-align: -2px; background: var(--acento); animation: cursor 900ms steps(2) infinite; }
.msg.error { align-self: flex-start; color: #ffd0d5; background: rgb(255 77 94 / 0.1); border: 1px solid rgb(255 77 94 / 0.35); }
.msg .autor { display: block; margin-bottom: 2px; font-family: var(--mono); font-size: 10px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--acento); opacity: 0.8; }
.msg.usuario .autor { text-align: right; color: var(--texto-2); }
.herramienta { align-self: flex-start; display: inline-flex; align-items: center; gap: 8px; padding: 5px 10px; border-radius: 999px; font-family: var(--mono); font-size: 11.5px; color: var(--ambar); background: rgb(255 191 94 / 0.08); border: 1px solid rgb(255 191 94 / 0.25); }
.herramienta::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; box-shadow: 0 0 8px currentColor; }
.herramienta.ok { color: var(--verde); background: rgb(61 255 168 / 0.07); border-color: rgb(61 255 168 / 0.22); }
.herramienta.fallo { color: var(--rojo); background: rgb(255 77 94 / 0.07); border-color: rgb(255 77 94 / 0.25); }
@keyframes entrar { from { opacity: 0; transform: translateY(6px); } }
@keyframes cursor { 50% { opacity: 0; } }

/* ───── acciones rápidas ───── */
.rapidas { display: flex; gap: 8px; overflow-x: auto; padding: 2px 14px 10px; scrollbar-width: none; flex: 0 0 auto; }
.rapidas::-webkit-scrollbar { display: none; }
.rapidas button { flex: 0 0 auto; padding: 8px 14px; border-radius: 999px; font-size: 13.5px; color: var(--texto); background: var(--superficie); border: 1px solid var(--linea-fuerte); white-space: nowrap; }
.rapidas button:active { border-color: var(--acento); color: var(--acento); }

/* ───── pie ───── */
.pie { flex: 0 0 auto; padding: 0 14px 14px; display: flex; flex-direction: column; gap: 10px; }
.compositor { display: flex; align-items: center; gap: 6px; padding: 5px 5px 5px 16px; border-radius: 999px; background: var(--superficie-alta); border: 1px solid var(--linea-fuerte); }
.compositor:focus-within { border-color: rgb(var(--acento-rgb) / 0.55); box-shadow: 0 0 0 3px rgb(var(--acento-rgb) / 0.12); }
.compositor input { flex: 1; min-width: 0; height: 40px; border: 0; outline: 0; background: transparent; font-size: 16px; }
.compositor input::placeholder { color: var(--texto-3); }
.enviar { width: 40px; height: 40px; flex: 0 0 auto; display: grid; place-items: center; border-radius: 50%; color: var(--fondo); background: var(--acento); box-shadow: 0 0 18px rgb(var(--acento-rgb) / 0.4); transition: opacity 150ms, transform 150ms; }
.enviar:disabled { opacity: 0.3; box-shadow: none; }
.enviar:active { transform: scale(0.94); }
.hablar {
  position: relative; display: flex; align-items: center; justify-content: center; gap: 12px; height: 64px; border-radius: 22px;
  color: var(--acento); font-weight: 600; font-size: 15.5px; letter-spacing: 0.01em;
  background: linear-gradient(180deg, rgb(var(--acento-rgb) / 0.16), rgb(var(--acento-rgb) / 0.06));
  border: 1px solid rgb(var(--acento-rgb) / 0.42);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.06), 0 0 28px -8px rgb(var(--acento-rgb) / 0.6);
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: none;
  transition: transform 140ms, background 160ms, color 160ms, border-color 160ms;
}
.hablar-anillo { position: absolute; inset: -1px; border-radius: inherit; pointer-events: none; }
.hablar.grabando { color: var(--fondo); background: var(--verde); border-color: var(--verde); transform: scale(0.98); box-shadow: 0 0 40px -4px rgb(61 255 168 / 0.8); }
.hablar.grabando .hablar-anillo { animation: pulso 1.1s ease-out infinite; }
.hablar.ocupado { opacity: 0.55; }
@keyframes pulso { from { box-shadow: 0 0 0 0 rgb(61 255 168 / 0.6); } to { box-shadow: 0 0 0 16px rgb(61 255 168 / 0); } }

/* ───── emparejar ───── */
.emparejar { position: relative; min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 32px 26px; text-align: center; }
.emparejar canvas { width: 180px; height: 180px; }
.emparejar h1 { margin: 0; font-size: 24px; font-weight: 600; }
.emparejar p { margin: 0; color: var(--texto-2); font-size: 15px; max-width: 34ch; }
.emparejar b { color: var(--texto); font-weight: 600; }
.form-codigo { display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 300px; margin-top: 6px; }
.form-codigo input { height: 60px; text-align: center; font-family: var(--mono); font-size: 30px; letter-spacing: 0.4em; padding-left: 0.4em; border-radius: var(--radio); border: 1px solid var(--linea-fuerte); background: var(--superficie-alta); outline: 0; }
.form-codigo input:focus { border-color: var(--acento); box-shadow: 0 0 0 3px rgb(var(--acento-rgb) / 0.15); }
.primario { height: 48px; padding: 0 20px; border-radius: 12px; font-weight: 600; color: var(--fondo); background: var(--acento); box-shadow: 0 0 22px rgb(var(--acento-rgb) / 0.35); }
.peligro { height: 48px; padding: 0 16px; border-radius: 12px; color: var(--rojo); border: 1px solid rgb(255 77 94 / 0.4); }
.tenue { color: var(--texto-3) !important; }
.pequeno { font-size: 13px !important; }

/* ───── hoja de información ───── */
.hoja { position: fixed; inset: 0; z-index: 10; display: flex; align-items: flex-end; background: rgb(0 0 0 / 0.55); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }
.hoja-panel { width: 100%; max-height: 90%; overflow-y: auto; padding: 22px 20px calc(20px + env(safe-area-inset-bottom)); border-radius: 22px 22px 0 0; background: #07121c; border-top: 1px solid var(--linea-fuerte); animation: subir 240ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.hoja h2 { margin: 0 0 4px; font-size: 19px; }
.dispositivo { margin: 0 0 14px; color: var(--texto-3); font-family: var(--mono); font-size: 12px; }
.nota-seguridad { padding: 12px 14px; border-radius: 12px; font-size: 14px; color: var(--texto-2); background: rgb(255 191 94 / 0.07); border: 1px solid rgb(255 191 94 / 0.28); }
.nota-seguridad b { display: block; margin-bottom: 3px; color: var(--ambar); }
.consejos { margin: 14px 0; padding-left: 18px; color: var(--texto-2); font-size: 14px; }
.consejos li { margin: 6px 0; }
.consejos b { color: var(--texto); }
.hoja-botones { display: flex; gap: 10px; justify-content: space-between; }
@keyframes subir { from { transform: translateY(40px); opacity: 0; } }

/* ───── aviso flotante ───── */
.aviso { position: fixed; left: 14px; right: 14px; bottom: calc(150px + env(safe-area-inset-bottom)); z-index: 20; padding: 12px 14px; border-radius: 12px; font-size: 14px; background: #0c1a27; border: 1px solid var(--linea-fuerte); box-shadow: 0 18px 40px -12px #000; animation: entrar 200ms; }
.aviso.error { border-color: rgb(255 77 94 / 0.5); }
.sin-js { padding: 30px; text-align: center; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`
