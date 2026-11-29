import type { Theme, ThemeDefinition } from './theme'

// HSL (degrees, percent, percent) to #rrggbb.
export function hsl(h: number, s: number, l: number) {
  const hue = ((h % 360) + 360) % 360
  const sat = Math.min(100, Math.max(0, s)) / 100
  const light = Math.min(100, Math.max(0, l)) / 100
  const a = sat * Math.min(light, 1 - light)
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    const value = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

// #rrggbb to [hue, saturation, lightness].
export function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [0, 0, l * 100]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [(h * 60 + 360) % 360, s * 100, l * 100]
}

// Device bodies are drawn in neutral aluminum and plastic that read well on any page.
const hardware: Omit<Theme['hardware'], 'led'> = {
  silverLight: '#e4e8ee',
  silverDark: '#8d96a4',
  deckLight: '#f2f4f7',
  deckDark: '#b6bdc7',
  frontLight: '#aab1bc',
  frontDark: '#5c6470',
  caseLight: '#3a4352',
  caseDark: '#161b24',
  caseEdge: '#4a5566',
  frame: '#10151e',
  bezel: '#05080d',
  bezelDetail: '#1d2533',
  keyboard: '#2b313b',
  trackpad: '#c9cfd8',
  notch: '#737b87',
  vent: '#5b6678',
  bay: '#0d1118',
  bayEdge: '#323b4a',
  highlight: '#ffffff',
}

// The lit display inside device illustrations, as a ramp around one hue. hue 216 reproduces the
// original blue screen.
function screen(hue: number, saturation = 100): Theme['screen'] {
  const s = (value: number) => value * (saturation / 100)
  return {
    glare: hsl(hue - 8, s(85), 62),
    light: hsl(hue, s(74), 47),
    mid: hsl(hue + 4, s(79), 34),
    edge: hsl(hue + 5, s(82), 22),
    shade: hsl(hue + 5, s(88), 19),
    glow: hsl(hue - 16, s(100), 65),
    line: hsl(hue - 17, s(100), 78),
    lineCore: hsl(hue - 21, s(100), 93),
    bloom: hsl(hue - 19, s(100), 69),
  }
}

export interface ThemeSpec {
  id: string
  name: string
  scheme: 'light' | 'dark'
  // Hue and saturation that tint every neutral (page, surfaces, borders, text).
  hue: number
  saturation: number
  // The one vivid color, used for buttons, links, and live wires.
  accent: string
  // Text on a filled accent button; pick whichever of light or dark reads best.
  accentContrast?: string
  // Screen hue and saturation inside device illustrations; defaults to the accent's.
  screenHue?: number
  screenSaturation?: number
  // Overrides for anything the builder derives, e.g. a colored header band.
  header?: Theme['header']
  accentOverrides?: Partial<Theme['accent']>
  appOverrides?: Partial<Theme['app']>
  graphOverrides?: Partial<Theme['graph']>
  successColor?: string
}

// Build a full theme from a few choices, so every theme shares the same lightness steps and
// stays readable.
export function buildTheme(spec: ThemeSpec): ThemeDefinition {
  const { hue: h, saturation: s, scheme } = spec
  const dark = scheme === 'dark'
  const [accentHue, accentSat] = toHsl(spec.accent)

  const app: Theme['app'] = dark
    ? {
        background: hsl(h, s, 9),
        surface: hsl(h, s * 0.9, 12.5),
        border: hsl(h, s * 0.55, 21),
        text: hsl(h, Math.min(s, 30) * 0.6, 92),
        textMuted: hsl(h, s * 0.4, 64),
        hover: hsl(h, s * 0.85, 16),
        shadow: '#00000080',
      }
    : {
        background: hsl(h, s, 94),
        surface: hsl(h, s, 97.5),
        border: hsl(h, s * 0.7, 82),
        text: hsl(h, Math.min(s * 1.6, 40), 14),
        textMuted: hsl(h, Math.min(s, 20), 37),
        hover: hsl(h, s, 89.5),
        shadow: `${hsl(h, Math.min(s * 1.6, 40), 14)}33`,
      }
  Object.assign(app, spec.appOverrides)

  const accent: Theme['accent'] = {
    base: spec.accent,
    bright: dark ? hsl(accentHue, Math.min(accentSat, 90), 72) : hsl(accentHue, Math.min(accentSat, 70), 34),
    soft: dark ? hsl(accentHue, Math.min(accentSat, 45), 21) : hsl(accentHue, Math.min(accentSat, 55), 87),
    contrast: spec.accentContrast ?? '#ffffff',
    ...spec.accentOverrides,
  }

  const screenColors = screen(spec.screenHue ?? accentHue, spec.screenSaturation)

  const graph: Theme['graph'] = {
    ...(dark
      ? { wire: hsl(h, s * 0.25, 55), wireLive: accent.base, dot: hsl(h, s * 0.25, 65), dotLive: accent.base }
      : { wire: hsl(h, s * 0.4, 62), wireLive: accent.base, dot: hsl(h, s * 0.4, 68), dotLive: accent.base }),
    ...spec.graphOverrides,
  }

  return {
    id: spec.id,
    name: spec.name,
    scheme,
    colors: {
      app,
      // By default the header blends into the page with a dividing line.
      header: spec.header ?? { background: app.background, text: app.text, border: app.border },
      accent,
      status: { success: spec.successColor ?? (dark ? '#8ee6ab' : '#2f8a5a') },
      graph,
      screen: screenColors,
      hardware: { ...hardware, led: screenColors.glow },
    },
  }
}
