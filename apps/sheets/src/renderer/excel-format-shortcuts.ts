/// Number formats and borders of Excel's Ctrl+Shift+<symbol> shortcuts, by
/// their row in the sheets shortcut table (the chords live there; the window
/// handler in global-shortcuts.ts matches them). The Home tab's quick buttons
/// share the Excel style codes below.

import { currencyToken, regionalCurrency } from './regional-format'

export const PERCENT_STYLE = '0%'
export const COMMA_STYLE = '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)'

const decimalDigits = (decimals: number): string => (decimals > 0 ? `.${'0'.repeat(decimals)}` : '')

export function accountingStyle(symbol: string, decimals = 2): string {
  const s = `"${symbol}"`
  const number = `#,##0${decimalDigits(decimals)}`
  return `_(${s}* ${number}_);_(${s}* \\(${number}\\);_(${s}* "-"${'?'.repeat(decimals)}_);_(@_)`
}

export function currencyStyle(symbol: string, decimals = 2): string {
  const s = currencyToken(symbol)
  const number = `#,##0${decimalDigits(decimals)}`
  return `${s}${number}_);(${s}${number})`
}

/// The Home tab's Accounting button: the region's currency, like Excel.
export function ribbonAccountingStyle(): string {
  const { symbol, decimals } = regionalCurrency()
  return accountingStyle(symbol, decimals)
}

/// `shortcuts.csv` row → the number format its chord applies
export const NUMBER_FORMAT_SHORTCUTS: Readonly<Record<string, string>> = {
  'sheets-68': 'General',
  'sheets-69': '#,##0.00',
  'sheets-70': 'h:mm AM/PM',
  'sheets-71': 'd-mmm-yy',
  // the region's currency at the moment the chord is pressed, like the ribbon button
  get 'sheets-72'() {
    const { symbol, decimals } = regionalCurrency()
    return currencyStyle(symbol, decimals)
  },
  'sheets-73': PERCENT_STYLE,
  'sheets-74': '0.00E+00',
}

/// outline border / no border (the row's two sub-actions)
export const BORDER_SHORTCUT_ROW = 'sheets-75'
