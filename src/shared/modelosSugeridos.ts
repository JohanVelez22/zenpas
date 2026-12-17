/**
 * Modelos de Ollama sugeridos para Zenpas: solo los que conversan en español, usan bien las herramientas y
 * ven la pantalla (todo en uno). Probados en una RTX 4050 de 6 GB (diciembre de 2026).
 */
export const MODELOS_SUGERIDOS = [
  { id: 'qwen3.5:4b', nota: 'Todo en uno y el más rápido: conversa, usa herramientas y ve la pantalla y la cámara (unos 3,3 GB; cabe en una GPU de 6 GB). En una RTX 4050 acertó 10 de 10 órdenes en ~1 s.' },
  { id: 'qwen3.5:9b', nota: 'Todo en uno y más listo, para tarjetas de 8 GB o más (unos 6,6 GB).' },
  { id: 'qwen3.5:2b', nota: 'Todo en uno ligero, para equipos sin tarjeta gráfica o con poca memoria (unos 2,7 GB).' }
]
