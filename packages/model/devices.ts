export type Dial = {
  label: string
  min: number
  max: number
  initial: number
  step: number
  unit: string
}

const dial = (
  label: string,
  min: number,
  max: number,
  initial: number,
  step: number,
  unit: string,
): Dial => ({ label, min, max, initial, step, unit })

/** Registry shared by the command validator, parameter editor and preset builder. */
export const devices = {
  eq: {
    name: 'Equalizer',
    description: 'Shape the lows, mids and highs.',
    controls: {
      Low: dial('Low', -12, 12, 0, 0.5, 'dB'),
      Mid: dial('Mid', -12, 12, 0, 0.5, 'dB'),
      High: dial('High', -12, 12, 0, 0.5, 'dB'),
    },
  },
  compressor: {
    name: 'Compressor',
    description: 'Reduce the difference between loud and soft sounds.',
    controls: {
      Threshold: dial('Threshold', -60, 0, -18, 1, 'dB'),
      Ratio: dial('Ratio', 1, 16, 4, 0.5, ':1'),
      Attack: dial('Attack', 1, 150, 12, 1, 'ms'),
      Release: dial('Release', 10, 800, 120, 5, 'ms'),
    },
  },
  limiter: {
    name: 'Limiter',
    description: 'Keep peaks below a set ceiling.',
    controls: {
      Gain: dial('Gain', -12, 12, 0, 0.5, 'dB'),
      Ceiling: dial('Ceiling', -18, 0, -1, 0.1, 'dB'),
    },
  },
  pocket: {
    name: 'Pocket',
    description: 'Shape audio with a syncopated gate that follows the song tempo.',
    controls: {
      Depth: dial('Depth', 0, 100, 54, 1, '%'),
      Swing: dial('Swing', 50, 70, 58, 1, '%'),
      Sustain: dial('Sustain', 15, 100, 68, 1, '%'),
    },
  },
  echo: {
    name: 'Echo',
    description: 'Add a delayed repeat to the signal.',
    controls: {
      Delay: dial('Delay', 30, 750, 310, 5, 'ms'),
      Mix: dial('Mix', 0, 100, 24, 1, '%'),
    },
  },
} satisfies Record<string, { name: string; description: string; controls: Record<string, Dial> }>

export type Builtin = keyof typeof devices
export const builtinIds = Object.keys(devices) as [Builtin, ...Builtin[]]
export function defaults(type: Builtin): Record<string, number> {
  return Object.fromEntries(Object.entries(devices[type].controls).map(([id, def]) => [id, def.initial]))
}

export function validateParameters(type: Builtin, params: Record<string, number>) {
  const controls: Record<string, Dial> = devices[type].controls
  if (Object.keys(params).length !== Object.keys(controls).length)
    throw new Error('Missing or unknown parameter for ' + type)
  for (const [id, { min, max }] of Object.entries(controls)) {
    const value = params[id]
    if (!Number.isFinite(value) || value < min || value > max)
      throw new Error(`${type}.${id} must be between ${min} and ${max}`)
  }
}
