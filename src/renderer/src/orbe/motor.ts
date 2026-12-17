/**
 * Motor de dibujo del orbe. Dos capas superpuestas:
 *  - capa de núcleo: WebGL con un shader (plasma, brillo, ondas). Si WebGL no está disponible,
 *    se dibuja una versión aproximada con gradientes en canvas 2D.
 *  - capa HUD: canvas 2D con anillos de marcas, segmentos tipo reactor, onda de audio y partículas.
 * Todos los parámetros se interpolan cada fotograma para que los cambios de estado sean suaves.
 */
import type { OrbState } from '@shared/types'
import { coloresOrbe, hexARgb, mezclar, type RGB } from './colores'

export type EstiloOrbe = 'nucleo' | 'anillos' | 'plasma' | 'aro' | 'ondas' | 'galaxia' | 'cristal' | 'ecualizador' | 'radar' | 'minimo'

interface Parametros {
  c1: RGB
  c2: RGB
  intensidad: number
  velocidad: number
  escala: number
  reactividad: number
  espiral: number
  segmentos: number
  parpadeo: number
  respiracion: number
  // pesos del estilo
  nucleo: number
  anillos: number
  plasma: number
  /** instrumentación HUD (marcas, segmentos, retícula) */
  hud: number
  /** tamaño del núcleo de luz respecto al radio */
  tamNucleo: number
  /** aro de luz giratorio (estilo altavoz inteligente) */
  aro: number
  /** ondas horizontales que bailan con la voz */
  ondas: number
  /** brazos de estrellas en espiral */
  galaxia: number
  /** poliedro de cristal girando */
  cristal: number
  /** barras radiales que siguen la voz */
  ecualizador: number
  /** barrido de radar con ecos */
  radar: number
}

type PesosEstilo = Pick<Parametros, 'nucleo' | 'anillos' | 'plasma' | 'hud' | 'tamNucleo' | 'aro' | 'ondas' | 'galaxia' | 'cristal' | 'ecualizador' | 'radar'>

export { hexARgb }

const BASE: PesosEstilo = { nucleo: 1, anillos: 0, plasma: 0, hud: 0, tamNucleo: 1, aro: 0, ondas: 0, galaxia: 0, cristal: 0, ecualizador: 0, radar: 0 }
/** Cada estilo se ve claramente distinto (antes solo cambiaban pesos y apenas se notaba). */
const ESTILOS: Record<EstiloOrbe, PesosEstilo> = {
  nucleo: { ...BASE, nucleo: 1, anillos: 0.7, plasma: 0.3, hud: 1 },
  anillos: { ...BASE, nucleo: 0.45, anillos: 1.35, plasma: 0, hud: 1.35, tamNucleo: 0.62 },
  plasma: { ...BASE, nucleo: 0.9, anillos: 0, plasma: 1.7, hud: 0, tamNucleo: 1.3 },
  aro: { ...BASE, nucleo: 0.12, plasma: 0, hud: 0, tamNucleo: 0.55, aro: 1 },
  ondas: { ...BASE, nucleo: 0.35, plasma: 0.5, hud: 0, tamNucleo: 0.75, ondas: 1 },
  galaxia: { ...BASE, nucleo: 0.7, plasma: 0.6, hud: 0.12, tamNucleo: 0.7, galaxia: 1 },
  cristal: { ...BASE, nucleo: 0.6, plasma: 0.2, hud: 0.25, tamNucleo: 0.6, cristal: 1 },
  ecualizador: { ...BASE, nucleo: 0.55, plasma: 0.15, hud: 0, tamNucleo: 0.55, ecualizador: 1 },
  radar: { ...BASE, nucleo: 0.4, plasma: 0, hud: 0.2, tamNucleo: 0.45, radar: 1 },
  /** un punto de luz pequeño que solo late: no distrae y casi no gasta gráfica */
  minimo: { ...BASE, nucleo: 0.8, plasma: 0, hud: 0, tamNucleo: 0.38 }
}
export const ESTILOS_ORBE = Object.keys(ESTILOS) as EstiloOrbe[]

/** Movimiento e intensidad de cada estado; el color sale de la paleta resuelta (colores.ts). */
const MOVIMIENTO: Record<OrbState, Omit<Parametros, 'c1' | 'c2' | keyof PesosEstilo>> = {
  reposo: { intensidad: 0.62, velocidad: 0.35, escala: 0.92, reactividad: 0.3, espiral: 0, segmentos: 0.1, parpadeo: 0, respiracion: 1 },
  escuchando: { intensidad: 1.05, velocidad: 0.8, escala: 1.07, reactividad: 1, espiral: 0, segmentos: 0.2, parpadeo: 0, respiracion: 0.3 },
  pensando: { intensidad: 0.9, velocidad: 2.8, escala: 0.95, reactividad: 0.15, espiral: 1, segmentos: 0.4, parpadeo: 0, respiracion: 0.2 },
  hablando: { intensidad: 1, velocidad: 0.9, escala: 1.02, reactividad: 1.1, espiral: 0, segmentos: 0.2, parpadeo: 0, respiracion: 0.2 },
  ejecutando: { intensidad: 0.95, velocidad: 1.7, escala: 0.98, reactividad: 0.2, espiral: 0.2, segmentos: 1, parpadeo: 0, respiracion: 0.2 },
  error: { intensidad: 0.85, velocidad: 0.35, escala: 0.94, reactividad: 0.1, espiral: 0, segmentos: 0, parpadeo: 1, respiracion: 0.6 }
}

function perfil(o: OpcionesMotor): Parametros {
  const estado = MOVIMIENTO[o.estado] ? o.estado : 'reposo'
  const { c1, c2 } = coloresOrbe(estado, { accent: o.acento, stateColors: o.colores, monochrome: o.monocromo })
  return { c1, c2, ...MOVIMIENTO[estado], ...(ESTILOS[o.estilo] ?? ESTILOS.nucleo) }
}

/* ───────────────────────── Shader ───────────────────────── */

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec2 uCentro;
uniform float uT, uRadio, uInt, uNivel, uPlasma, uNucleo, uParp, uEspiral;
uniform vec3 uC1, uC2;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ruido(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ v += a * ruido(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return v;
}
void main(){
  vec2 p = (gl_FragCoord.xy - uCentro) / uRadio;
  float r = length(p);
  if (r > 2.2) { gl_FragColor = vec4(0.0); return; }
  float a = atan(p.y, p.x);
  // espiral: el plasma gira más rápido cerca del centro
  float a2 = a + uEspiral * (2.5 / (r + 0.35) - uT * 1.6);
  vec2 q = vec2(cos(a2), sin(a2)) * r * 1.7;
  float n = fbm(q + vec2(uT * 0.13, -uT * 0.09) + 0.8 * fbm(q * 1.6 - uT * 0.21));
  float rr = r * (1.0 - 0.16 * uPlasma * (n - 0.5));

  float nucleo = exp(-rr * rr * 6.5) * (0.75 + 0.7 * uNivel);
  float caliente = exp(-rr * rr * 38.0) * (0.8 + 0.4 * uNivel);
  float halo = exp(-r * 2.4) * 0.5 + exp(-r * 0.9) * 0.08;

  // membrana: borde de la esfera que vibra con la voz
  float memR = 0.7 + 0.05 * uNivel * sin(a * 6.0 + uT * 5.0) + 0.03 * uNivel * sin(a * 11.0 - uT * 7.0);
  float membrana = exp(-pow((r - memR) * 22.0, 2.0)) * (0.35 + 0.65 * uNucleo);

  // ondas que salen del núcleo con el nivel de audio
  float ondas = 0.0;
  for (int i = 0; i < 3; i++){
    float fase = fract(uT * 0.45 + float(i) / 3.0);
    float rad = 0.55 + fase * 1.0;
    ondas += exp(-pow((r - rad) * 16.0, 2.0)) * (1.0 - fase) * (0.15 + uNivel * 1.2);
  }

  // filamentos de plasma dentro de la esfera
  float filamento = smoothstep(0.42, 0.85, n) * smoothstep(1.05, 0.15, r);
  float venas = pow(1.0 - abs(sin((n * 5.0 + r * 1.5) * 3.14159)), 10.0) * smoothstep(0.95, 0.2, r);

  vec3 c = uC1 * (nucleo * 1.25 + halo * 0.7 + membrana * 0.9 + ondas * 0.75)
         + mix(uC2, uC1, n) * (filamento * 0.95 + venas * 0.55) * (0.35 + uPlasma)
         + vec3(1.0) * caliente * (0.55 + 0.5 * uNucleo);
  float parpadeo = 1.0 - uParp * 0.45 * (0.5 + 0.5 * sin(uT * 5.0));
  c *= uInt * parpadeo * smoothstep(2.15, 1.45, r);
  c = 1.0 - exp(-c * 1.5);
  c += (hash(gl_FragCoord.xy + uT) - 0.5) / 255.0;
  float alfa = clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0);
  gl_FragColor = vec4(c, alfa);
}
`

interface CapaGL {
  gl: WebGLRenderingContext
  u: Record<string, WebGLUniformLocation | null>
}

function crearGL(canvas: HTMLCanvasElement): CapaGL | null {
  try {
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false })
    if (!gl) return null
    const compilar = (tipo: number, src: string): WebGLShader | null => {
      const s = gl.createShader(tipo)
      if (!s) return null
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn('[orbe] shader', gl.getShaderInfoLog(s))
        return null
      }
      return s
    }
    const vs = compilar(gl.VERTEX_SHADER, VERT)
    const fs = compilar(gl.FRAGMENT_SHADER, FRAG)
    if (!vs || !fs) return null
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(prog, 'p')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    const u: CapaGL['u'] = {}
    for (const n of ['uRes', 'uCentro', 'uT', 'uRadio', 'uInt', 'uNivel', 'uPlasma', 'uNucleo', 'uParp', 'uEspiral', 'uC1', 'uC2'])
      u[n] = gl.getUniformLocation(prog, n)
    gl.clearColor(0, 0, 0, 0)
    return { gl, u }
  } catch {
    return null
  }
}

interface Particula {
  ang: number
  rad: number
  vel: number
  tam: number
  fase: number
}

export interface OpcionesMotor {
  estado: OrbState
  acento: string
  estilo: EstiloOrbe
  nivelRef?: { current: number }
  /** fracción del lado menor que ocupa el radio del núcleo */
  radio?: number
  /** dibuja menos detalle (vista previa pequeña / modo compacto) */
  simple?: boolean
  /** colores propios por estado (theme.stateColors) */
  colores?: Partial<Record<OrbState, string>>
  /** todos los estados con el color de acento */
  monocromo?: boolean
}

export class MotorOrbe {
  private capaGL: CapaGL | null
  private ctxNucleo: CanvasRenderingContext2D | null = null
  private ctx: CanvasRenderingContext2D
  private actual: Parametros
  private objetivo: Parametros
  private opciones: OpcionesMotor
  private particulas: Particula[] = []
  private raf = 0
  private t = 0
  private ultimo = 0
  private nivel = 0
  private rot = [0, 0, 0, 0]
  private ancho = 1
  private alto = 1
  private dpr = 1
  private reducido = false
  private mq: MediaQueryList | null = null
  readonly usaWebGL: boolean

  constructor(
    private lienzoNucleo: HTMLCanvasElement,
    private lienzoHud: HTMLCanvasElement,
    opciones: OpcionesMotor
  ) {
    this.opciones = opciones
    this.capaGL = crearGL(lienzoNucleo)
    this.usaWebGL = !!this.capaGL
    if (!this.capaGL) this.ctxNucleo = lienzoNucleo.getContext('2d')
    this.ctx = lienzoHud.getContext('2d')!
    this.objetivo = perfil(opciones)
    this.actual = structuredClone(this.objetivo)
    const n = opciones.simple ? 28 : 84
    for (let i = 0; i < n; i++)
      this.particulas.push({
        ang: Math.random() * Math.PI * 2,
        rad: 1.08 + Math.random() * 0.62,
        vel: (0.15 + Math.random() * 0.5) * (Math.random() < 0.15 ? -1 : 1),
        tam: 0.6 + Math.random() * 1.4,
        fase: Math.random()
      })
    if (typeof matchMedia !== 'undefined') {
      this.mq = matchMedia('(prefers-reduced-motion: reduce)')
      this.reducido = this.mq.matches
      this.mq.addEventListener?.('change', this.alCambiarMovimiento)
    }
  }

  private alCambiarMovimiento = (e: MediaQueryListEvent): void => {
    this.reducido = e.matches
  }

  actualizar(o: Partial<OpcionesMotor>): void {
    this.opciones = { ...this.opciones, ...o }
    this.objetivo = perfil(this.opciones)
  }

  redimensionar(ancho: number, alto: number): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1)
    this.ancho = Math.max(1, ancho)
    this.alto = Math.max(1, alto)
    for (const c of [this.lienzoNucleo, this.lienzoHud]) {
      c.width = Math.round(this.ancho * this.dpr)
      c.height = Math.round(this.alto * this.dpr)
    }
    if (this.capaGL) this.capaGL.gl.viewport(0, 0, this.lienzoNucleo.width, this.lienzoNucleo.height)
  }

  iniciar(): void {
    this.ultimo = performance.now()
    const paso = (ahora: number): void => {
      // la marca de tiempo de requestAnimationFrame puede ser anterior a performance.now() del
      // arranque: un dt negativo hacía que la interpolación se alejara del objetivo (radio negativo)
      const dt = Math.max(0, Math.min(0.05, (ahora - this.ultimo) / 1000))
      this.ultimo = ahora
      this.fotograma(dt)
      this.raf = requestAnimationFrame(paso)
    }
    this.raf = requestAnimationFrame(paso)
  }

  detener(): void {
    cancelAnimationFrame(this.raf)
    this.mq?.removeEventListener?.('change', this.alCambiarMovimiento)
    const ext = this.capaGL?.gl.getExtension('WEBGL_lose_context')
    ext?.loseContext()
  }

  private interpolar(dt: number): void {
    const k = 1 - Math.exp(-dt * 3.2)
    const a = this.actual as unknown as Record<string, number | RGB>
    const b = this.objetivo as unknown as Record<string, number | RGB>
    for (const clave of Object.keys(b)) {
      const va = a[clave]
      const vb = b[clave]
      if (Array.isArray(va) && Array.isArray(vb)) a[clave] = mezclar(va, vb, k)
      else a[clave] = (va as number) + ((vb as number) - (va as number)) * k
    }
    // nivel de audio suavizado: sube rápido, baja despacio
    const bruto = Math.max(0, Math.min(1, this.opciones.nivelRef?.current ?? 0))
    const kn = bruto > this.nivel ? 1 - Math.exp(-dt * 25) : 1 - Math.exp(-dt * 6)
    this.nivel += (bruto - this.nivel) * kn
  }

  private fotograma(dt: number): void {
    this.interpolar(dt)
    const p = this.actual
    const mov = this.reducido ? 0.12 : 1
    this.t += dt * mov * (0.6 + p.velocidad * 0.4)
    const nivel = this.nivel * p.reactividad
    const respira = 1 + 0.035 * Math.sin(this.t * 1.3) * p.respiracion * (this.reducido ? 0 : 1)
    const lado = Math.min(this.ancho, this.alto)
    const R = Math.max(1, lado * (this.opciones.radio ?? 0.3) * p.escala * respira * (1 + 0.07 * nivel))
    const cx = this.ancho / 2
    const cy = this.alto / 2

    if (this.capaGL) this.dibujarGL(R, nivel)
    else this.dibujarNucleo2D(cx, cy, R, nivel)
    this.dibujarHud(dt * mov, cx, cy, R, nivel)
  }

  private dibujarGL(R: number, nivel: number): void {
    const { gl, u } = this.capaGL!
    const p = this.actual
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(u.uRes, this.lienzoNucleo.width, this.lienzoNucleo.height)
    gl.uniform2f(u.uCentro, this.lienzoNucleo.width / 2, this.lienzoNucleo.height / 2)
    gl.uniform1f(u.uT, this.t)
    gl.uniform1f(u.uRadio, R * this.dpr * p.tamNucleo)
    gl.uniform1f(u.uInt, p.intensidad)
    gl.uniform1f(u.uNivel, nivel)
    gl.uniform1f(u.uPlasma, p.plasma)
    gl.uniform1f(u.uNucleo, p.nucleo)
    gl.uniform1f(u.uParp, p.parpadeo)
    gl.uniform1f(u.uEspiral, p.espiral)
    gl.uniform3f(u.uC1, p.c1[0], p.c1[1], p.c1[2])
    gl.uniform3f(u.uC2, p.c2[0], p.c2[1], p.c2[2])
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** Alternativa sin WebGL: gradientes radiales con mezcla aditiva. */
  private dibujarNucleo2D(cx: number, cy: number, R: number, nivel: number): void {
    const ctx = this.ctxNucleo
    if (!ctx) return
    const p = this.actual
    const d = this.dpr
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.clearRect(0, 0, this.ancho, this.alto)
    ctx.globalCompositeOperation = 'lighter'
    const parp = 1 - p.parpadeo * 0.45 * (0.5 + 0.5 * Math.sin(this.t * 5))
    const k = p.intensidad * parp
    const col = (c: RGB, a: number): string => `rgba(${(c[0] * 255) | 0},${(c[1] * 255) | 0},${(c[2] * 255) | 0},${Math.max(0, Math.min(1, a))})`
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 2.1)
    halo.addColorStop(0, col(p.c1, 0.45 * k))
    halo.addColorStop(0.35, col(p.c2, 0.16 * k))
    halo.addColorStop(1, col(p.c2, 0))
    ctx.fillStyle = halo
    ctx.fillRect(cx - R * 2.2, cy - R * 2.2, R * 4.4, R * 4.4)
    const nucleo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.75)
    nucleo.addColorStop(0, `rgba(255,255,255,${0.9 * k})`)
    nucleo.addColorStop(0.18, col(p.c1, 0.85 * k))
    nucleo.addColorStop(0.6, col(p.c2, 0.25 * k * (0.6 + nivel)))
    nucleo.addColorStop(1, col(p.c2, 0))
    ctx.fillStyle = nucleo
    ctx.beginPath()
    ctx.arc(cx, cy, R * 0.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = col(p.c1, 0.55 * k)
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.arc(cx, cy, R * 0.7, 0, Math.PI * 2)
    ctx.stroke()
    for (let i = 0; i < 3; i++) {
      const fase = (this.t * 0.45 + i / 3) % 1
      ctx.strokeStyle = col(p.c1, (1 - fase) * (0.1 + nivel) * 0.6 * k)
      ctx.beginPath()
      ctx.arc(cx, cy, R * (0.55 + fase), 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
  }

  private dibujarHud(dt: number, cx: number, cy: number, R: number, nivel: number): void {
    const ctx = this.ctx
    const p = this.actual
    const d = this.dpr
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.clearRect(0, 0, this.ancho, this.alto)
    ctx.globalCompositeOperation = 'lighter'
    const parp = 1 - p.parpadeo * 0.45 * (0.5 + 0.5 * Math.sin(this.t * 5))
    const A = p.anillos * p.hud * Math.min(1, p.intensidad + 0.25) * parp
    const c = `${(p.c1[0] * 255) | 0},${(p.c1[1] * 255) | 0},${(p.c1[2] * 255) | 0}`
    const c2 = `${(p.c2[0] * 255) | 0},${(p.c2[1] * 255) | 0},${(p.c2[2] * 255) | 0}`
    const v = p.velocidad
    this.rot[0] += dt * 0.05 * v
    this.rot[1] -= dt * (0.22 + 0.5 * p.segmentos) * v
    this.rot[2] += dt * 0.14 * v
    this.rot[3] -= dt * 0.08 * v
    const TAU = Math.PI * 2

    // 1. anillo exterior de marcas (escala graduada)
    const rMarcas = R * 1.5
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(this.rot[0])
    ctx.lineWidth = 1
    const nMarcas = this.opciones.simple ? 72 : 144
    for (let i = 0; i < nMarcas; i++) {
      const larga = i % 12 === 0
      const media = i % 4 === 0
      const l = larga ? 9 : media ? 5 : 2.5
      const ang = (i / nMarcas) * TAU
      const alfa = (larga ? 0.55 : media ? 0.32 : 0.18) * A
      ctx.strokeStyle = `rgba(${c},${alfa})`
      ctx.beginPath()
      ctx.moveTo(Math.cos(ang) * rMarcas, Math.sin(ang) * rMarcas)
      ctx.lineTo(Math.cos(ang) * (rMarcas - l), Math.sin(ang) * (rMarcas - l))
      ctx.stroke()
    }
    // arco fino que encierra las marcas, con dos huecos
    ctx.strokeStyle = `rgba(${c},${0.16 * A})`
    ctx.beginPath()
    ctx.arc(0, 0, rMarcas + 5, 0.15, Math.PI - 0.15)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, 0, rMarcas + 5, Math.PI + 0.15, TAU - 0.15)
    ctx.stroke()
    ctx.restore()

    // 2. segmentos tipo reactor
    const rSeg = R * 1.3
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(this.rot[1])
    const nSeg = Math.round(3 + p.segmentos * 9)
    const hueco = 0.12
    const largoSeg = TAU / nSeg - hueco
    for (let i = 0; i < nSeg; i++) {
      const a0 = (i / nSeg) * TAU
      const barrido = p.segmentos > 0.5 ? 0.35 + 0.65 * Math.max(0, Math.sin(this.t * 4 - i * 0.7)) : 1
      ctx.strokeStyle = `rgba(${c},${(0.42 + nivel * 0.4) * A * barrido})`
      ctx.lineWidth = 3.2
      ctx.beginPath()
      ctx.arc(0, 0, rSeg, a0, a0 + largoSeg * (p.segmentos > 0.5 ? 1 : 0.62))
      ctx.stroke()
      ctx.lineWidth = 1
      ctx.strokeStyle = `rgba(${c},${0.2 * A})`
      ctx.beginPath()
      ctx.arc(0, 0, rSeg + 6, a0 + 0.04, a0 + largoSeg * 0.3)
      ctx.stroke()
    }
    ctx.restore()

    // 3. anillo fino con muescas
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(this.rot[3])
    ctx.strokeStyle = `rgba(${c2},${0.28 * A})`
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(0, 0, R * 1.14, 0, TAU)
    ctx.stroke()
    ctx.fillStyle = `rgba(${c},${0.7 * A})`
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * TAU
      ctx.save()
      ctx.rotate(ang)
      ctx.fillRect(R * 1.14 - 1, -5, 2, 10)
      ctx.restore()
    }
    ctx.restore()

    // 4. anillo interior discontinuo
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(this.rot[2])
    ctx.setLineDash([2, 6])
    ctx.strokeStyle = `rgba(${c},${0.32 * A})`
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(0, 0, R * 0.9, 0, TAU)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()

    // 5. onda de audio alrededor del núcleo (solo en los estilos con instrumentación)
    const pOnda = Math.min(1, p.hud * 1.2 + p.galaxia * 0.2)
    const puntos = this.opciones.simple ? 96 : 192
    const amp = R * (0.02 + 0.16 * nivel)
    for (let capa = 0; capa < 2; capa++) {
      ctx.strokeStyle = capa === 0 ? `rgba(${c},${(0.35 + nivel * 0.6) * parp * pOnda})` : `rgba(${c2},${(0.18 + nivel * 0.35) * parp * pOnda})`
      ctx.lineWidth = capa === 0 ? 1.4 : 1
      ctx.beginPath()
      for (let i = 0; i <= puntos; i++) {
        const ang = (i / puntos) * TAU
        const t = this.t * (capa ? -1.3 : 1)
        const ruido = Math.sin(ang * 5 + t * 3) * 0.5 + Math.sin(ang * 9 - t * 4.3) * 0.3 + Math.sin(ang * 14 + t * 7.1) * 0.2
        const rad = R * (1.0 + capa * 0.03) + ruido * amp * (capa ? 0.7 : 1)
        const x = cx + Math.cos(ang) * rad
        const y = cy + Math.sin(ang) * rad
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }

    // 6. partículas en órbita (en espiral al pensar)
    const visiblesParticulas = this.opciones.estilo === 'minimo' ? 0 : 1
    for (const q of visiblesParticulas ? this.particulas : []) {
      q.ang += dt * q.vel * (0.35 + v * 0.55)
      let rad = q.rad
      if (p.espiral > 0.01) {
        const ciclo = (this.t * 0.18 + q.fase) % 1
        rad = q.rad * (1 - p.espiral * 0.55 * ciclo) + p.espiral * 0.12
        q.ang += dt * p.espiral * 1.6 * (1.8 - ciclo)
      }
      rad *= R * (1 + nivel * 0.12 * Math.sin(q.fase * 20 + this.t * 3))
      const x = cx + Math.cos(q.ang) * rad
      const y = cy + Math.sin(q.ang) * rad
      const brillo = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this.t * 2 + q.fase * 30))) * parp * Math.min(1, p.intensidad + 0.2) * Math.min(1, 0.15 + p.hud + p.plasma * 0.3)
      ctx.fillStyle = `rgba(${q.fase > 0.7 ? c2 : c},${0.75 * brillo})`
      ctx.beginPath()
      ctx.arc(x, y, q.tam, 0, TAU)
      ctx.fill()
      if (q.tam > 1.6) {
        ctx.fillStyle = `rgba(${c},${0.12 * brillo})`
        ctx.beginPath()
        ctx.arc(x, y, q.tam * 3.2, 0, TAU)
        ctx.fill()
      }
    }

    this.dibujarExtras(ctx, cx, cy, R, nivel, parp, c, c2)

    // 7. retícula: cuatro marcas cardinales fijas
    ctx.strokeStyle = `rgba(${c},${0.4 * A})`
    ctx.lineWidth = 1
    const rr = R * 1.72
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * TAU
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr)
      ctx.lineTo(cx + Math.cos(ang) * (rr + 10), cy + Math.sin(ang) * (rr + 10))
      ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
  }

  /** Estilos nuevos: aro de luz, ondas, galaxia y cristal (se mezclan con suavidad al cambiar). */
  private dibujarExtras(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, nivel: number, parp: number, c: string, c2: string): void {
    const p = this.actual
    const TAU = Math.PI * 2
    const I = Math.min(1, p.intensidad + 0.2) * parp

    // aro de luz: anillo tenue con un arco brillante que gira (rápido al pensar, entero al escuchar)
    if (p.aro > 0.01) {
      const rA = R * 1.2
      const w = Math.max(3, R * 0.09)
      ctx.lineCap = 'round'
      ctx.lineWidth = w
      ctx.strokeStyle = `rgba(${c2},${0.16 * p.aro * I})`
      ctx.beginPath()
      ctx.arc(cx, cy, rA, 0, TAU)
      ctx.stroke()
      const giro = this.t * (0.8 + p.espiral * 3.5)
      const largo = 0.9 + p.reactividad * 1.3 + nivel * 2.2
      const pasos = 28
      for (let i = 0; i < pasos; i++) {
        const f = i / pasos
        ctx.strokeStyle = `rgba(${c},${(1 - f) * 0.9 * p.aro * I})`
        ctx.beginPath()
        ctx.arc(cx, cy, rA, giro - largo * f, giro - largo * (f + 1 / pasos) - 0.01, true)
        ctx.stroke()
      }
      // brillo exterior y respiración con la voz
      ctx.lineWidth = w * 2.6
      ctx.strokeStyle = `rgba(${c},${(0.05 + nivel * 0.25) * p.aro * I})`
      ctx.beginPath()
      ctx.arc(cx, cy, rA, 0, TAU)
      ctx.stroke()
      ctx.lineCap = 'butt'
    }

    // ondas: tres curvas de luz horizontales que se mueven con la voz
    if (p.ondas > 0.01) {
      const ancho = R * 1.8
      const capas = [
        { col: c, f: 1.6, v: 1.9, a: 1, w: 2.2 },
        { col: c2, f: 2.3, v: -1.4, a: 0.75, w: 1.6 },
        { col: c, f: 3.1, v: 2.6, a: 0.5, w: 1.1 }
      ]
      for (const k of capas) {
        const amp = R * (0.1 + 0.7 * nivel + 0.08 * Math.sin(this.t * 1.3)) * k.a * (0.5 + 0.5 * p.ondas)
        ctx.strokeStyle = `rgba(${k.col},${0.75 * p.ondas * I})`
        ctx.lineWidth = k.w
        ctx.beginPath()
        for (let i = 0; i <= 120; i++) {
          const x = -1 + (2 * i) / 120
          const env = Math.pow(1 - x * x, 2)
          const y = Math.sin(x * Math.PI * k.f + this.t * k.v * (1 + p.velocidad)) * amp * env
          if (i === 0) ctx.moveTo(cx + x * ancho, cy + y)
          else ctx.lineTo(cx + x * ancho, cy + y)
        }
        ctx.stroke()
      }
    }

    // galaxia: brazos de estrellas que giran (y se enroscan al pensar)
    if (p.galaxia > 0.01) {
      const n = this.opciones.simple ? 140 : 320
      for (let i = 0; i < n; i++) {
        const brazo = i % 3
        const f = ((i * 0.618034) % 1) ** 0.8
        const rad = R * (0.25 + f * 1.45) * (1 + nivel * 0.15)
        const ang = brazo * (TAU / 3) + f * (2.6 + p.espiral * 2) + this.t * (0.25 + p.velocidad * 0.15) / (0.4 + f)
        const disp = Math.sin(i * 12.9898) * 0.22 * (1 - f * 0.5)
        const x = cx + Math.cos(ang + disp) * rad
        const y = cy + Math.sin(ang + disp) * rad * 0.82
        const b = (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(this.t * 3 + i))) * (1 - f * 0.6) * p.galaxia * I
        ctx.fillStyle = `rgba(${i % 5 === 0 ? c2 : c},${0.85 * b})`
        ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8)
      }
    }

    // ecualizador: barras radiales que crecen con la voz (y barren en círculo al pensar)
    if (p.ecualizador > 0.01) {
      const n = this.opciones.simple ? 36 : 64
      const r0 = R * 0.78
      ctx.lineCap = 'round'
      ctx.lineWidth = Math.max(1.6, ((TAU * r0) / n) * 0.42)
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * TAU - Math.PI / 2
        const onda =
          0.5 + 0.5 * Math.sin(i * 0.9 + this.t * 6.1) * Math.sin(i * 0.37 - this.t * 3.7)
        const barrido = p.espiral > 0.05 ? Math.max(0, Math.cos(ang - this.t * 2.4)) ** 4 * p.espiral : 0
        const alto = R * (0.06 + 0.04 * Math.sin(this.t * 1.4 + i) + nivel * 0.75 * onda + barrido * 0.45 + p.segmentos * 0.12 * onda)
        const f = Math.min(1, alto / (R * 0.6))
        ctx.strokeStyle = `rgba(${f > 0.55 ? c2 : c},${(0.45 + 0.5 * f) * p.ecualizador * I})`
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0)
        ctx.lineTo(cx + Math.cos(ang) * (r0 + alto), cy + Math.sin(ang) * (r0 + alto))
        ctx.stroke()
      }
      ctx.lineCap = 'butt'
    }

    // radar: anillos concéntricos, un barrido que gira y ecos que se encienden al pasar
    if (p.radar > 0.01) {
      const rR = R * 1.45
      ctx.lineWidth = 1
      for (let k = 1; k <= 3; k++) {
        ctx.strokeStyle = `rgba(${c},${0.18 * p.radar * I})`
        ctx.beginPath()
        ctx.arc(cx, cy, (rR * k) / 3, 0, TAU)
        ctx.stroke()
      }
      ctx.strokeStyle = `rgba(${c},${0.1 * p.radar * I})`
      ctx.beginPath()
      ctx.moveTo(cx - rR, cy)
      ctx.lineTo(cx + rR, cy)
      ctx.moveTo(cx, cy - rR)
      ctx.lineTo(cx, cy + rR)
      ctx.stroke()
      const giro = this.t * (0.9 + p.espiral * 2.5 + p.segmentos * 1.2)
      const estela = 1.1
      const pasos = 24
      for (let i = 0; i < pasos; i++) {
        const a0 = giro - (estela * i) / pasos
        ctx.fillStyle = `rgba(${c},${(1 - i / pasos) * 0.22 * p.radar * I})`
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.arc(cx, cy, rR, a0 - estela / pasos, a0)
        ctx.closePath()
        ctx.fill()
      }
      ctx.strokeStyle = `rgba(${c},${0.85 * p.radar * I})`
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(giro) * rR, cy + Math.sin(giro) * rR)
      ctx.stroke()
      // ecos: posiciones fijas que brillan justo después del barrido (más con la voz)
      for (let i = 0; i < 9; i++) {
        const ang = (i * 2.399963) % TAU
        const rad = rR * (0.3 + ((i * 0.618034) % 1) * 0.65)
        const tras = (((giro - ang) % TAU) + TAU) % TAU
        const b = Math.exp(-tras * 1.6) * (0.5 + nivel)
        if (b < 0.02) continue
        ctx.fillStyle = `rgba(${i % 3 === 0 ? c2 : c},${Math.min(1, b) * p.radar * I})`
        ctx.beginPath()
        ctx.arc(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad, 2 + 2 * b, 0, TAU)
        ctx.fill()
      }
    }

    // cristal: icosaedro de alambre girando, más grande cuando habla
    if (p.cristal > 0.01) {
      const g = (1 + Math.sqrt(5)) / 2
      const V: [number, number, number][] = [
        [-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]
      ]
      const ax = this.t * 0.37 * (0.6 + p.velocidad * 0.4)
      const ay = this.t * 0.53 * (0.6 + p.velocidad * 0.4)
      const esc = (R * 1.05 * (1 + nivel * 0.18)) / Math.hypot(1, g)
      const P = V.map(([x, y, z]) => {
        const y1 = y * Math.cos(ax) - z * Math.sin(ax)
        const z1 = y * Math.sin(ax) + z * Math.cos(ax)
        const x2 = x * Math.cos(ay) + z1 * Math.sin(ay)
        const z2 = -x * Math.sin(ay) + z1 * Math.cos(ay)
        return [cx + x2 * esc, cy + y1 * esc, z2] as const
      })
      ctx.lineWidth = 1.3
      for (let i = 0; i < 12; i++)
        for (let j = i + 1; j < 12; j++) {
          const [a, b] = [V[i]!, V[j]!]
          if (Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - 2) > 0.01) continue
          const prof = (P[i]![2] + P[j]![2]) / (2 * g) // -1 (atrás) … 1 (delante)
          ctx.strokeStyle = `rgba(${prof > 0 ? c : c2},${(0.25 + 0.55 * (prof + 1) / 2 + nivel * 0.3) * p.cristal * I})`
          ctx.beginPath()
          ctx.moveTo(P[i]![0], P[i]![1])
          ctx.lineTo(P[j]![0], P[j]![1])
          ctx.stroke()
        }
      ctx.fillStyle = `rgba(${c},${0.8 * p.cristal * I})`
      for (const q of P) ctx.fillRect(q[0] - 1.3, q[1] - 1.3, 2.6, 2.6)
    }
  }
}
