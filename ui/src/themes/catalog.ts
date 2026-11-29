import { buildTheme } from './build'

// Light themes.

// The default: the original forest-green header band over a muted sage-grey page. The page,
// cards, and hover rows all sit a step darker than a typical light theme, so nothing glares white
// around the header.
export const sageTheme = buildTheme({
  id: 'sage',
  name: 'Sage',
  scheme: 'light',
  hue: 160,
  saturation: 10,
  accent: '#367d70',
  accentOverrides: { bright: '#2a6a5d', soft: '#bdd4cc' },
  appOverrides: {
    background: '#d9e1de',
    surface: '#e2e9e6',
    border: '#bac7c2',
    text: '#1f2e29',
    textMuted: '#4b5c56',
    hover: '#ccd6d2',
    shadow: '#1f2e2926',
  },
  header: { background: '#2f6658', text: '#f0f5f3', border: '#2f6658' },
  graphOverrides: { wire: '#8e9e98', dot: '#9daca7' },
  successColor: '#2b7d52',
  screenHue: 170,
  screenSaturation: 75,
})

// Dark themes.

// Deep navy with indigo accents.
export const midnightTheme = buildTheme({
  id: 'midnight',
  name: 'Midnight',
  scheme: 'dark',
  hue: 228,
  saturation: 38,
  accent: '#5868f0',
  screenHue: 228,
})

// Plum twilight with orchid accents.
export const duskTheme = buildTheme({
  id: 'dusk',
  name: 'Dusk',
  scheme: 'dark',
  hue: 272,
  saturation: 26,
  accent: '#c779e0',
  accentContrast: '#220a2c',
})

// Neutral graphite with a light-grey accent and no color at all except the device screens.
export const graphiteTheme = buildTheme({
  id: 'graphite',
  name: 'Graphite',
  scheme: 'dark',
  hue: 220,
  saturation: 5,
  accent: '#e3e5e8',
  accentContrast: '#141518',
  accentOverrides: { bright: '#f1f2f4', soft: '#2c2f34' },
  screenHue: 216,
  screenSaturation: 35,
})
