/**
 * La pantalla de Zenpas se rompe en fragmentos 3D: una captura de la ventana se parte en triángulos
 * (más pequeños cerca del impacto, en el centro) que salen despedidos hacia la cámara y hacia los
 * lados girando en los tres ejes, con perspectiva, sombreado según hacia dónde miran y un borde
 * incandescente. Al rearmarse, la animación va hacia atrás y los fragmentos vuelven a su sitio.
 *
 * Cada fragmento es un triángulo, así que la textura se proyecta exacta con una transformación afín.
 * Sin captura (por ejemplo, en el modo de pruebas) los fragmentos son de cristal oscuro.
 */

export interface Fragmento {
  /** vértices en píxeles de la pantalla, relativos al centroide */
  v: [number, number][]
  /** centroide en la pantalla */
  cx: number
  cy: number
  /** velocidad (px/s en x, y; z hacia la cámara) */
  vx: number
  vy: number
  vz: number
  /** giro en rad/s alrededor de x, y, z */
  gx: number
  gy: number
  gz: number
  retardo: number
}

function azar(semilla: number): () => number {
  let s = semilla >>> 0 || 7
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/**
 * Parte un rectángulo w×h en triángulos: una malla irregular más densa en el centro (donde «impacta»).
 * Devuelve los triángulos en coordenadas de pantalla (para pruebas y para crear los fragmentos).
 */
export function triangular(w: number, h: number, semilla = 1, columnas = 9, filas = 6): [number, number][][] {
  const r = azar(semilla)
  // coordenadas de la malla concentradas hacia el centro (curva en S invertida)
  const eje = (n: number, largo: number): number[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const u = i / n
      const c = 0.5 + Math.sign(u - 0.5) * Math.abs(u - 0.5) ** 1.35 * 2 ** 0.35
      return c * largo
    })
  const xs = eje(columnas, w)
  const ys = eje(filas, h)
  const p: [number, number][][] = ys.map((y, j) =>
    xs.map((x, i) => {
      const borde = i === 0 || j === 0 || i === columnas || j === filas
      const dx = borde && (i === 0 || i === columnas) ? 0 : (r() - 0.5) * (w / columnas) * 0.6
      const dy = borde && (j === 0 || j === filas) ? 0 : (r() - 0.5) * (h / filas) * 0.6
      return [x + dx, y + dy]
    })
  )
  const tris: [number, number][][] = []
  for (let j = 0; j < filas; j++)
    for (let i = 0; i < columnas; i++) {
      const a = p[j]![i]!
      const b = p[j]![i + 1]!
      const c = p[j + 1]![i + 1]!
      const d = p[j + 1]![i]!
      if (r() < 0.5) tris.push([a, b, c], [a, c, d])
      else tris.push([a, b, d], [b, c, d])
    }
  return tris
}

export function crearFragmentos(w: number, h: number, semilla = Date.now()): Fragmento[] {
  const r = azar(semilla ^ 0x9e3779b9)
  const ox = w / 2
  const oy = h / 2
  const diag = Math.hypot(w, h)
  return triangular(w, h, semilla).map((t) => {
    const cx = (t[0]![0] + t[1]![0] + t[2]![0]) / 3
    const cy = (t[0]![1] + t[1]![1] + t[2]![1]) / 3
    const dx = cx - ox
    const dy = cy - oy
    const dist = Math.hypot(dx, dy) || 1
    // los del centro, más cerca del impacto, salen antes y más rápido
    const cerca = 1 - Math.min(1, dist / (diag / 2))
    const fuerza = (0.12 + 0.45 * cerca + r() * 0.18) * diag
    return {
      v: t.map(([x, y]) => [x - cx, y - cy] as [number, number]),
      cx,
      cy,
      vx: (dx / dist) * fuerza * (0.7 + r() * 0.5),
      vy: (dy / dist) * fuerza * (0.7 + r() * 0.5) - diag * 0.04,
      vz: (0.08 + r() * 0.3 + cerca * 0.3) * diag,
      gx: (r() - 0.5) * 4.5,
      gy: (r() - 0.5) * 4.5,
      gz: (r() - 0.5) * 2.5,
      retardo: (1 - cerca) * 0.09 + r() * 0.04
    }
  })
}

type V3 = [number, number, number]

function girar([x, y, z]: V3, ax: number, ay: number, az: number): V3 {
  // x
  let c = Math.cos(ax)
  let s = Math.sin(ax)
  ;[y, z] = [y * c - z * s, y * s + z * c]
  // y
  c = Math.cos(ay)
  s = Math.sin(ay)
  ;[x, z] = [x * c + z * s, -x * s + z * c]
  // z
  c = Math.cos(az)
  s = Math.sin(az)
  ;[x, y] = [x * c - y * s, x * s + y * c]
  return [x, y, z]
}

/** posición de los vértices de un fragmento `t` segundos después del estallido (proyectados) */
export function proyectar(f: Fragmento, t: number, w: number, h: number): { puntos: [number, number][]; z: number; luz: number } {
  const tt = Math.max(0, t - f.retardo)
  const focal = Math.hypot(w, h) * 0.9
  const ax = f.gx * tt
  const ay = f.gy * tt
  const az = f.gz * tt
  // se frena un poco (aire) y cae con algo de gravedad
  const avance = (1 - Math.exp(-tt * 0.9)) / 0.9
  const px = f.cx + f.vx * avance
  const py = f.cy + f.vy * avance + 120 * tt * tt
  const pz = f.vz * avance
  const vs = f.v.map(([x, y]) => girar([x, y, 0], ax, ay, az))
  const puntos = vs.map(([x, y, z]) => {
    const zz = pz + z
    const k = focal / Math.max(focal * 0.12, focal - zz)
    return [w / 2 + (px + x - w / 2) * k, h / 2 + (py + y - h / 2) * k] as [number, number]
  })
  // normal de la cara tras girar: cuanto más de canto, más oscura
  const n = girar([0, 0, 1], ax, ay, az)
  return { puntos, z: pz, luz: Math.abs(n[2]) }
}

/**
 * Dibuja los fragmentos. `t` en segundos desde el estallido; `imagen` es la captura de la ventana (o
 * null). Los más lejanos primero.
 */
export function dibujarFragmentos(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, frags: Fragmento[], imagen: CanvasImageSource | null): void {
  const sw = imagen ? (imagen as HTMLImageElement | ImageBitmap).width : w
  const sh = imagen ? (imagen as HTMLImageElement | ImageBitmap).height : h
  const ex = sw / w
  const ey = sh / h
  const lista = frags.map((f) => ({ f, p: proyectar(f, t, w, h) })).sort((a, b) => a.p.z - b.p.z)
  const calor = Math.max(0, 1 - t / 1.4)
  for (const { f, p } of lista) {
    const [d0, d1, d2] = p.puntos as [[number, number], [number, number], [number, number]]
    // fuera de la pantalla o demasiado cerca: no se dibuja
    if ([d0, d1, d2].every(([x, y]) => x < -200 || y < -200 || x > w + 200 || y > h + 200)) continue
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(d0[0], d0[1])
    ctx.lineTo(d1[0], d1[1])
    ctx.lineTo(d2[0], d2[1])
    ctx.closePath()
    if (imagen) {
      ctx.clip()
      // afín exacta: triángulo de la captura → triángulo proyectado
      const s = f.v.map(([x, y]) => [(f.cx + x) * ex, (f.cy + y) * ey]) as [number, number][]
      const [s0, s1, s2] = s as [[number, number], [number, number], [number, number]]
      const den = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1])
      if (Math.abs(den) > 1e-6) {
        const a = ((d1[0] - d0[0]) * (s2[1] - s0[1]) - (d2[0] - d0[0]) * (s1[1] - s0[1])) / den
        const b = ((d1[1] - d0[1]) * (s2[1] - s0[1]) - (d2[1] - d0[1]) * (s1[1] - s0[1])) / den
        const c = ((d2[0] - d0[0]) * (s1[0] - s0[0]) - (d1[0] - d0[0]) * (s2[0] - s0[0])) / den
        const d = ((d2[1] - d0[1]) * (s1[0] - s0[0]) - (d1[1] - d0[1]) * (s2[0] - s0[0])) / den
        const e = d0[0] - a * s0[0] - c * s0[1]
        const g = d0[1] - b * s0[0] - d * s0[1]
        ctx.setTransform(a, b, c, d, e, g)
        ctx.drawImage(imagen, 0, 0)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      }
      // sombra según la orientación (profundidad)
      ctx.fillStyle = `rgba(0,0,0,${(0.65 * (1 - p.luz) + 0.1).toFixed(3)})`
      ctx.fill()
    } else {
      const gr = ctx.createLinearGradient(d0[0], d0[1], d2[0], d2[1])
      gr.addColorStop(0, `rgba(36,70,92,${(0.6 + 0.35 * p.luz).toFixed(3)})`)
      gr.addColorStop(1, `rgba(10,20,30,${(0.8 + 0.15 * p.luz).toFixed(3)})`)
      ctx.fillStyle = gr
      ctx.fill()
    }
    ctx.restore()
    // borde: brillo de cristal y, al principio, incandescente por la explosión
    ctx.beginPath()
    ctx.moveTo(d0[0], d0[1])
    ctx.lineTo(d1[0], d1[1])
    ctx.lineTo(d2[0], d2[1])
    ctx.closePath()
    ctx.lineWidth = 1.2
    // al volver a su sitio, las aristas se desvanecen: la pantalla queda entera
    ctx.globalAlpha = Math.min(1, t / 0.08)
    ctx.strokeStyle = calor > 0.02 ? `rgba(255,${(150 + 80 * p.luz).toFixed(0)},70,${(0.85 * calor + 0.15).toFixed(3)})` : `rgba(190,230,255,${(0.25 + 0.35 * p.luz).toFixed(3)})`
    ctx.stroke()
    ctx.globalAlpha = 1
  }
}

/** grietas en la pantalla justo antes del estallido: las aristas de los fragmentos, desde el centro */
export function dibujarGrietasPantalla(ctx: CanvasRenderingContext2D, w: number, h: number, progreso: number, frags: Fragmento[]): void {
  if (progreso <= 0) return
  const radio = Math.hypot(w, h) * 0.3 * progreso
  ctx.save()
  ctx.lineWidth = 0.7
  ctx.shadowColor = 'rgba(255,120,60,0.8)'
  ctx.shadowBlur = 6
  for (const f of frags) {
    if (Math.hypot(f.cx - w / 2, f.cy - h / 2) > radio) continue
    ctx.strokeStyle = `rgba(255,225,200,${(0.12 + 0.3 * progreso).toFixed(3)})`
    ctx.beginPath()
    f.v.forEach(([x, y], i) => (i ? ctx.lineTo(f.cx + x, f.cy + y) : ctx.moveTo(f.cx + x, f.cy + y)))
    ctx.closePath()
    ctx.stroke()
  }
  ctx.restore()
}
