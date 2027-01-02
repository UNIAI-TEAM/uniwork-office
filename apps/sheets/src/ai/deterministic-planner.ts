import type { WorkbookCommandBatch } from '@genoffice/xlsx-gateway/domain/workbook-dsl'

export class UnsupportedPromptError extends Error {
  constructor() {
    super('Try “set A1 to 42”, “formula B1 = SUM(A1:A10)”, or “rename sheet to Budget”.')
    this.name = 'UnsupportedPromptError'
  }
}

export function planPrompt(
  prompt: string,
  options: { readonly revision: number; readonly sheetId: string },
): WorkbookCommandBatch {
  const transactionId = `local-${crypto.randomUUID()}`
  const batch = (
    summary: string,
    operation: WorkbookCommandBatch['operations'][number],
  ): WorkbookCommandBatch => ({
    dslVersion: 1,
    transactionId,
    baseRevision: options.revision,
    summary,
    operations: [operation],
  })
  // the hint quotes its examples, and they get pasted back with the quotes on
  const normalized = prompt
    .trim()
    .replace(/^["'\u201c\u2018]([^"'\u201c\u201d\u2018\u2019]*)["'\u201d\u2019]$/, '$1')
    .trim()
  const setMatch = /^set\s+([a-z]{1,3}[1-9][0-9]{0,6})\s+to\s+(.+)$/i.exec(normalized)
  if (setMatch) {
    const address = setMatch[1]?.toUpperCase()
    const rawValue = setMatch[2]
    if (!address || !rawValue) {
      throw new UnsupportedPromptError()
    }
    return batch(`Set ${address}`, {
      op: 'set_cell',
      sheetId: options.sheetId,
      address,
      value: parseScalar(rawValue),
    })
  }

  const formulaMatch = /^formula\s+([a-z]{1,3}[1-9][0-9]{0,6})\s*=\s*(.+)$/i.exec(normalized)
  if (formulaMatch) {
    const address = formulaMatch[1]?.toUpperCase()
    const formula = formulaMatch[2]
    if (!address || !formula) {
      throw new UnsupportedPromptError()
    }
    return batch(`Set formula in ${address}`, {
      op: 'set_formula',
      sheetId: options.sheetId,
      address,
      formula: `=${formula}`,
    })
  }

  const renameMatch = /^rename\s+sheet\s+to\s+(.+)$/i.exec(normalized)
  if (renameMatch?.[1]) {
    return batch('Rename current sheet', {
      op: 'rename_sheet',
      sheetId: options.sheetId,
      name: renameMatch[1].trim(),
    })
  }

  throw new UnsupportedPromptError()
}

export function isOfflinePrompt(prompt: string): boolean {
  try {
    planPrompt(prompt, { revision: 0, sheetId: '' })
    return true
  } catch {
    return false
  }
}

function parseScalar(rawValue: string): string | number | boolean | null {
  if (rawValue === 'null') return null
  if (rawValue.toLowerCase() === 'true') return true
  if (rawValue.toLowerCase() === 'false') return false
  const numericValue = Number(rawValue)
  if (!Number.isFinite(numericValue) || rawValue.trim() === '') return rawValue
  // Keep an integer literal as text only if conversion would change its digits.
  if (!Number.isSafeInteger(numericValue) && /^[+-]?\d+$/.test(rawValue)) {
    if (BigInt(numericValue) !== BigInt(rawValue)) return rawValue
  }
  return numericValue
}
