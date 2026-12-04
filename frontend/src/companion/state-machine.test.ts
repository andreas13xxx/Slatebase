import { describe, expect, it } from 'vitest'
import { INITIAL_MACHINE_STATE, PLAY_CHANCE, transition, type MachineState } from './state-machine'

const never = () => 0.99
const always = () => 0

const at = (state: MachineState['state'], after: MachineState['state'] = 'idle'): MachineState => ({ state, after })

describe('companion state machine', () => {
  it('wakes a sleeping creature on typing and input', () => {
    expect(transition(at('sleep'), { type: 'typing' }, never).state).toBe('idle')
    expect(transition(at('sleep'), { type: 'input' }, never).state).toBe('idle')
  })

  it('leaves other states alone on typing', () => {
    const m = at('walk', 'sleep')
    expect(transition(m, { type: 'typing' }, never)).toBe(m)
  })

  it('goes to sleep by walking to a resting place first', () => {
    expect(transition(at('idle'), { type: 'sleepy' }, never)).toEqual({ state: 'walk', after: 'sleep' })
  })

  it('does not fall asleep during a reminder, a celebration or an inspection', () => {
    for (const state of ['remind', 'happy', 'inspect'] as const) {
      const m = at(state)
      expect(transition(m, { type: 'sleepy' }, never)).toBe(m)
    }
  })

  it('wanders only from idle', () => {
    expect(transition(INITIAL_MACHINE_STATE, { type: 'wander' }, never)).toEqual({ state: 'walk', after: 'idle' })
    const sleeping = at('sleep')
    expect(transition(sleeping, { type: 'wander' }, never)).toBe(sleeping)
  })

  it('sometimes wanders to a hiding place or to the ball of yarn', () => {
    expect(transition(INITIAL_MACHINE_STATE, { type: 'wander' }, always)).toEqual({ state: 'walk', after: 'hide' })
    expect(transition(INITIAL_MACHINE_STATE, { type: 'wander' }, () => 0.2)).toEqual({ state: 'walk', after: 'toy' })
  })

  it('ends hiding and playing by itself', () => {
    expect(transition(at('hide'), { type: 'timeout' }, never)).toEqual({ state: 'idle', after: 'idle' })
    expect(transition(at('toy'), { type: 'timeout' }, never)).toEqual({ state: 'idle', after: 'idle' })
  })

  it('enters the follow-up state on arrival', () => {
    expect(transition(at('walk', 'sleep'), { type: 'arrived' }, never)).toEqual({ state: 'sleep', after: 'idle' })
    expect(transition(at('walk', 'remind'), { type: 'arrived' }, never).state).toBe('remind')
  })

  it('ignores arrival outside walking', () => {
    const m = at('idle')
    expect(transition(m, { type: 'arrived' }, never)).toBe(m)
  })

  it('returns timed states to idle on timeout', () => {
    for (const state of ['happy', 'play', 'inspect'] as const) {
      expect(transition(at(state), { type: 'timeout' }, never).state).toBe('idle')
    }
  })

  it('celebrates a saved note unless a reminder is open', () => {
    expect(transition(at('idle'), { type: 'noteSaved' }, never).state).toBe('happy')
    const remind = at('remind')
    expect(transition(remind, { type: 'noteSaved' }, never)).toBe(remind)
  })

  it('walks over to inspect a new note', () => {
    expect(transition(at('idle'), { type: 'noteCreated' }, never)).toEqual({ state: 'walk', after: 'inspect' })
  })

  it('plays with the pointer only by chance and only from idle', () => {
    expect(transition(at('idle'), { type: 'pointerMoved' }, always).state).toBe('play')
    expect(PLAY_CHANCE).toBeLessThan(1)
    expect(transition(at('idle'), { type: 'pointerMoved' }, never).state).toBe('idle')
    expect(transition(at('sleep'), { type: 'pointerMoved' }, always).state).toBe('sleep')
  })

  it('gives a reminder priority and clears it when answered', () => {
    expect(transition(at('sleep'), { type: 'reminderDue' }, never)).toEqual({ state: 'walk', after: 'remind' })
    expect(transition(at('remind'), { type: 'reminderDone' }, never).state).toBe('idle')
  })

  it('does not turn a poke into a celebration while walking or reminding', () => {
    expect(transition(at('idle'), { type: 'poke' }, never).state).toBe('happy')
    expect(transition(at('walk'), { type: 'poke' }, never).state).toBe('walk')
    expect(transition(at('remind'), { type: 'poke' }, never).state).toBe('remind')
  })
})

describe('companion state machine: walking to a reminder', () => {
  it('is not turned into a nap', () => {
    const m: MachineState = { state: 'walk', after: 'remind' }
    expect(transition(m, { type: 'sleepy' }, () => 0.5)).toBe(m)
  })
})

describe('companion state machine: events on the way to a reminder', () => {
  it('ignores saved and created notes while walking to a reminder', () => {
    const m: MachineState = { state: 'walk', after: 'remind' }
    expect(transition(m, { type: 'noteSaved' }, () => 0.5)).toBe(m)
    expect(transition(m, { type: 'noteCreated' }, () => 0.5)).toBe(m)
  })
})
