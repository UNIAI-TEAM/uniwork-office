/**
 * UNI-3062: no path and no folder name of this computer goes to Mind. What an editor sends of a
 * local file (the question, the context, tool descriptions and results, skills) is read here for
 * paths, which become what `mark` gives for them (`[path]` if it is not said). A slash alone makes
 * no path: "and/or", "24/7", a web address and a page's own "/media/logo.png" stay as they are.
 */

const HIDDEN = '[path]'

export type PathMarker = (path: string) => string

/** a string literal of a JSON text, and nothing else in one that parses */
const LITERAL = /"(?:[^"\\\n]|\\.)*"/g

function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** the rules are case-sensitive, for the new-line guard below; these words are read in any case */
const anyCase = (words: string): string =>
  words.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`)

/** one folder of a path, which may hold spaces when a separator follows it */
const FOLDER = `[^\\\\/:*?"<>|\\r\\n]{0,120}`
const EXTENSIONS = anyCase(
  'docx?|docm|xlsx?|xlsm|pptx?|pptm|pdf|md|markdown|html?|txt|csv|tsv|odt|ods|odp|rtf|json|xml|png|jpe?g|gif|webp|svg|zip|tmp|bak|log',
)
/** the last part: up to a known extension, spaces and all, else up to the first space or mark */
const LAST = `(?:${FOLDER}?\\.(?:${EXTENSIONS})(?![\\p{L}\\p{N}_])|[^\\\\/\\s:*?"<>|'\`,;()\\[\\]{}]*)`
const REST = `(?:${FOLDER}[\\\\/]+)*${LAST}`
/** after `C:\`: a name with spaces belongs to the path only when another `\` follows it */
const REST_BACK = `(?:${FOLDER}\\\\{1,4}|[^\\\\/\\s:*?"<>|]{1,120}/)*${LAST}`

/** not inside a word; a `\n` written out in JSON is a break like any other */
const starts = (inside: string): string => `(?:(?<![${inside}])|(?<=\\\\[nrt]))`
/** `A:\n` written out in JSON is a label and a new line, not a drive */
const DRIVE = `[A-Za-z]:(?!\\\\[nrt](?:[^a-z\\\\]|$|\\\\[nrt]))(?=[\\\\/])`
const NAME = `[\\p{L}\\p{N}._$-]{1,63}`
/** `\\server\share`, also as JSON writes it; two backslashes twice over is LaTeX, not a server */
const UNC = `(?:\\\\\\\\(?=${NAME}\\\\(?!\\\\))|\\\\\\\\\\\\\\\\(?=${NAME}\\\\\\\\(?!\\\\)))`
const VARIABLE = `(?:%(?:${anyCase('USERPROFILE|APPDATA|LOCALAPPDATA|HOMEPATH|ONEDRIVE|TEMP|TMP|PROGRAMDATA|PROGRAMFILES')})%|\\$HOME|\\$\\{HOME\\})`
/**
 * the folders of a Linux or macOS desktop, and a drive as Git Bash or Cygwin writes it. A home and
 * removable media count only with something below a name, so that a page's own "/home/about" and
 * "/media/logo.png" are not one of them
 */
const UNIX_ROOT = `/(?:${[
  '(?:home|Users|media)/[^/\\s"\'<>]{1,80}',
  'root|tmp|var|etc|usr|opt|srv|data|mnt|bin|sbin|lib|lib64|boot|dev|proc|sys|snap|nix|cygdrive',
  'Applications|Library|System|Network|Volumes',
  'private/(?:var|tmp|etc)',
  'run/(?:user|media)',
  '[a-z]/Users',
].join('|')})(?=/)`

const rule = (source: string): RegExp => new RegExp(source, 'gu')
const FILE_URL = anyCase('file')

/** a quoted path is taken whole, whatever is in it; an apostrophe inside a word does not end it */
const QUOTED = rule(
  `(["'\`])(?:${DRIVE}|${UNC}|~(?=[\\\\/])|${FILE_URL}:(?=[\\\\/])|${VARIABLE}(?=[\\\\/])|${UNIX_ROOT})` +
    `(?:(?!\\1)[^\\r\\n]|\\1(?=[\\p{L}\\p{N}])){0,600}?\\1(?![\\p{L}\\p{N}])`,
)
const PATHS: readonly RegExp[] = [
  rule(`\\b${FILE_URL}:[\\\\/]+(?:[^\\s"'<>\`()\\[\\]]|\\([^\\s()]*\\))*`),
  rule(`${starts('\\p{L}\\p{N}')}${DRIVE}(?:\\\\{1,4}${REST_BACK}|/${REST})`),
  rule(`(?<![\\\\\\p{L}\\p{N}_:}])${UNC}${REST_BACK}`),
  rule(`(?<![\\p{L}\\p{N}_~])~[\\\\/](?=[\\p{L}\\p{N}._])${REST}`),
  rule(`${VARIABLE}[\\\\/]+${REST}`),
  rule(`${starts('\\p{L}\\p{N}_.~/\\\\-')}${UNIX_ROOT}/+${REST}`),
]

/** what a failed file call says; in such a text every quoted or absolute path goes */
const FAILED =
  /\bE(?:NOENT|ACCES|PERM|EXIST|ISDIR|NOTDIR|NOTEMPTY|BUSY|NOSPC|ROFS|MFILE|NFILE|IO|INVAL|NAMETOOLONG|XDEV|LOOP|DQUOT)\b|no such file or directory|permission denied|operation not permitted|cannot find the (?:file|path)|used by another process/i
const FAILED_QUOTED =
  /(?<![\p{L}\p{N}])(["'`])(?=(?:(?!\1)[^\r\n]){0,600}?[\\/])(?:(?!\1)[^\r\n]|\1(?=[\p{L}\p{N}])){0,600}?\1(?![\p{L}\p{N}])/gu
const FAILED_ABSOLUTE = /(?<![\p{L}\p{N}_.~/\\<\]-])\/(?:[^\s/"'<>]+\/)*[^\s/"'<>),;:]+/gu

const escape = (part: string): string => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** a folder or file this computer is known to use, with whatever stands under it */
function knownRule(path: string): RegExp | null {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]+/)
  // a drive or `/tmp` alone says nothing of anybody
  if (parts.filter(Boolean).length < 2) return null
  return new RegExp(
    `${parts.map(escape).join('[\\\\/]+')}(?![\\p{L}\\p{N}_])(?:[\\\\/]+${REST})?`,
    'giu',
  )
}

function scrubText(
  text: string,
  known: readonly string[],
  mark: PathMarker,
  failed: boolean,
): string {
  const whole = (found: string): string => mark(found)
  const inside = (found: string, quote: string): string =>
    `${quote}${mark(found.slice(1, -1))}${quote}`
  let out = text
  for (const path of [...new Set(known)].sort((a, b) => b.length - a.length)) {
    const found = knownRule(path)
    if (found) out = out.replace(found, whole)
  }
  if (failed) out = out.replace(FAILED_QUOTED, inside)
  out = out.replace(QUOTED, inside)
  for (const found of PATHS) out = out.replace(found, whole)
  return failed ? out.replace(FAILED_ABSOLUTE, whole) : out
}

/** `known`: paths to take out wherever they stand, however their separators are written */
export function scrubPaths(
  text: string,
  known: readonly string[] = [],
  mark: PathMarker = () => HIDDEN,
): string {
  return scrubText(text, known, mark, FAILED.test(text))
}

/**
 * An editor tool's result. One that is wholly a JSON object or array is the editor's envelope: each
 * string in it is read as what it says, once. Every other text, a JSON string inside an envelope
 * too, is read as it is written, so that a mark stands for exactly the characters put back for it.
 */
export function scrubResult(text: string, known: readonly string[], mark: PathMarker): string {
  const failed = FAILED.test(text)
  if (!isJson(text)) return scrubText(text, known, mark, failed)
  return text.replace(LITERAL, (literal) => {
    const value = JSON.parse(literal) as string
    // a failed call's own field with a slash is a path, as a quoted one is
    const out =
      failed && /[\\/]/.test(value) && !FAILED.test(value)
        ? mark(value)
        : scrubText(value, known, mark, failed)
    return out === value ? literal : JSON.stringify(out)
  })
}

/** every string of a value, however deep; keys are the wire's own and stay */
export function scrubValue(
  value: unknown,
  known: readonly string[] = [],
  mark?: PathMarker,
): unknown {
  if (typeof value === 'string') return scrubPaths(value, known, mark)
  if (Array.isArray(value)) return value.map((one) => scrubValue(one, known, mark))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubValue(v, known, mark)]))
}
