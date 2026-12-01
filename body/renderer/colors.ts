/**
 * Her bubble and talk bar in the colours of her design (BarColors, a skin's
 * `bar`): set as the `--her-bar-*` variables both pages already use, light or
 * dark as the system is. Null: the page's own colours.
 */

import type { BarColors } from '../../src/protocol/index.ts'

const VARS: Array<[keyof BarColors, string]> = [['background', '--her-bar-bg'], ['text', '--her-bar-text'], ['accent', '--her-bar-accent']]

let current: BarColors | null = null
const dark = window.matchMedia('(prefers-color-scheme: dark)')

function apply(): void {
  const style = document.documentElement.style
  for (const [key, name] of VARS) {
    const pair = current?.[key]
    if (pair === undefined) style.removeProperty(name)
    else style.setProperty(name, dark.matches ? pair.dark : pair.light)
  }
}

/** Follow the colours the body is given, and the system's light and dark. */
export function followColors(on: (listener: (colors: BarColors | null) => void) => void): void {
  on(colors => {
    current = colors
    apply()
  })
  dark.addEventListener('change', apply)
}
