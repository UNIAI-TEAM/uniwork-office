import {
  hiddenPassages,
  lostPassage,
  type HiddenPassage,
} from '@genoffice/file-parse/hidden-in-package'
import { clipText } from './preview'
import type { CommandContext } from './registry'
import { CliError, EXIT } from './result'

/** Says that a result has `{{label}}` where the file has more. */
export function warnHidden(ctx: CommandContext): void {
  ctx.warn({
    code: 'hidden_withheld',
    message: 'what the file hides from the AI is given as {{label}}',
  })
}

function refusal({ part, shown, marker }: HiddenPassage): string {
  return (
    `it would write over what the file hides from the AI: the paragraph "${clipText(shown, 120).text}" in ${part} ` +
    `holds words that are only shown as ${marker}; leave that paragraph as it is, or edit only the text beside them`
  )
}

/** Ops that are not to run, by their index, each with the reason. */
export type Refused = ReadonlyMap<number, string>

/**
 * Runs a batch so that nothing the file hides from the AI is lost: a caller saw
 * those words only as `{{label}}`, so a text it writes back would replace them.
 * `attempt` runs the first `count` ops on a fresh copy, except the refused ones,
 * and gives the file they make. An op that loses hidden words is found by
 * halving the batch and refused, and the batch runs again.
 */
export async function keepingHidden<T extends { bytes?: Uint8Array }>(
  hidden: readonly HiddenPassage[],
  kind: 'docx' | 'pptx',
  total: number,
  attempt: (refused: Refused, count: number) => Promise<T>,
): Promise<T> {
  const refused = new Map<number, string>()
  const lostIn = async ({ bytes }: T) =>
    bytes && hidden.length > 0 ? lostPassage(hidden, await hiddenPassages(kind, bytes)) : undefined
  for (;;) {
    const result = await attempt(refused, total)
    let lost = await lostIn(result)
    if (!lost) return result
    let first = 0
    for (let last = total - 1; first < last;) {
      const middle = (first + last) >> 1
      const part = await lostIn(await attempt(refused, middle + 1))
      if (part) {
        lost = part
        last = middle
      } else first = middle + 1
    }
    if (refused.has(first)) assertKept(lost)
    refused.set(first, refusal(lost))
  }
}

/** Refuses a whole command that would lose a passage. */
export function assertKept(lost: HiddenPassage | undefined): void {
  if (lost)
    throw new CliError(EXIT.usage, `nothing was written: ${refusal(lost)}`, undefined, {
      reason: 'op_rejected',
    })
}
