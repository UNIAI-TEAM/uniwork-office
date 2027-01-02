import { randomBytes } from 'node:crypto'

/**
 * UNI-3062: a path that may not leave the computer goes out as `[path-xxxxxxxx]` and is put back
 * before the editor reads the server, so that a document whose own words name a folder keeps them.
 * The pairs live as long as the app runs, in memory; a token is random, so that one left in the
 * server's history can never come back as another path.
 */

const TOKEN = /\[path-[0-9a-f]{8}\]/g
/** the end of a text that may still grow into a token */
const PARTLY = /\[(?:p(?:a(?:t(?:h(?:-[0-9a-f]{0,8})?)?)?)?)?$/

const tokenOf = new Map<string, string>()
const pathOf = new Map<string, string>()

/** `write` turns a path into what the text around it needs */
export function restorePaths(text: string, write: (path: string) => string = (p) => p): string {
  return text.replace(TOKEN, (token) => {
    const path = pathOf.get(token)
    return path === undefined ? token : write(path)
  })
}

/** for tokens standing inside strings of a JSON text */
export const restoreJsonPaths = (json: string): string =>
  restorePaths(json, (path) => JSON.stringify(path).slice(1, -1))

/** the token of a path: the same for the same path */
export function pathToken(text: string): string {
  // a path found around an earlier token stands for the words, never for the token
  const path = restorePaths(text)
  let token = tokenOf.get(path)
  if (!token) {
    do token = `[path-${randomBytes(4).toString('hex')}]`
    while (pathOf.has(token))
    tokenOf.set(path, token)
    pathOf.set(token, path)
  }
  return token
}

interface Restoring {
  push(chunk: string): void
  /** the stream is over: what was held back goes on */
  end(): void
}

/** hands a stream on only up to where `cut` says no token can be cut in two */
function held(
  cut: (text: string) => number,
  restore: (text: string) => string,
  hand: (text: string) => void,
): Restoring {
  let rest = ''
  const give = (upTo: number): void => {
    if (upTo <= 0) return
    const text = rest.slice(0, upTo)
    rest = rest.slice(upTo)
    hand(restore(text))
  }
  return {
    push(chunk) {
      rest += chunk
      give(cut(rest))
    },
    end: () => give(rest.length),
  }
}

/** an event stream, by whole frames: a blank line ends one */
export const restoringFrames = (
  restore: (text: string) => string,
  hand: (text: string) => void,
): Restoring => held((text) => /^[\s\S]*\r?\n\r?\n/.exec(text)?.[0].length ?? 0, restore, hand)

/** a text written piece by piece */
export const restoringText = (
  restore: (text: string) => string,
  hand: (text: string) => void,
): Restoring => held((text) => PARTLY.exec(text)?.index ?? text.length, restore, hand)
