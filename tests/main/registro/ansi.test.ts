import { describe, expect, it } from 'vitest'
import { quitarAnsi } from '../../../src/main/registro'

describe('quitarAnsi', () => {
  it('limpia los colores de node-llama-cpp', () => {
    expect(quitarAnsi('\u001b[90m[node-llama-cpp]\u001b[39m \u001b[31mfailed to allocate\u001b[39m')).toBe('[node-llama-cpp] failed to allocate')
    expect(quitarAnsi('normal [no ansi]')).toBe('normal [no ansi]')
  })
})
