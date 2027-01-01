import type { UniworkDocErrorCode, UniworkSourceFile } from '../../../shared/home-api'

/**
 * The line under a source file's name, as the web's: the channel or conversation of a chat file
 * (only a `chat_channel` gets a "#", unless its title has one). Other parents give none.
 */
export function sourceLocationOf(
  source: Pick<UniworkSourceFile, 'parent' | 'unit'>,
): string | null {
  const title = source.parent.title.trim()
  if (source.parent.kind === 'chat_dm') return title || null
  if (source.parent.kind === 'chat_channel' && title) {
    return title.startsWith('#') ? title : `#${title}`
  }
  return source.unit?.name.trim() || null
}

/**
 * UNI-1993 (UW-SOURCE-RO): can a source row open view only in the app? The server decides first
 * (`canOpenInApp`, which also carries its txt switch); the app only adds "an editor module reads
 * this file", mirroring the web's `sourceOpenAction`. The extensions are the ones the shell's
 * opener accepts (docx xlsx pptx pdf md markdown html htm txt); a txt goes to the markdown module.
 */
const OPEN_EXTENSIONS: ReadonlySet<string> = new Set([
  'docx',
  'xlsx',
  'pptx',
  'pdf',
  'md',
  'markdown',
  'html',
  'htm',
  'txt',
])

const EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/pdf': 'pdf',
  'text/markdown': 'md',
  'text/html': 'html',
  'text/plain': 'txt',
}

type SourceOpenFacts = Pick<UniworkSourceFile, 'canOpenInApp' | 'extension' | 'name' | 'mimeType'>

/** the row's extension as the server sent it (lowercase, no dot), else its name's, else its MIME type's */
function rawExtensionOf(
  source: Pick<UniworkSourceFile, 'extension' | 'name' | 'mimeType'>,
): string {
  const ext = source.extension.trim().toLowerCase().replace(/^\./, '')
  if (ext) return ext
  const dot = source.name.lastIndexOf('.')
  if (dot > 0 && dot < source.name.length - 1) return source.name.slice(dot + 1).toLowerCase()
  const mime = source.mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
  return EXTENSION_BY_MIME[mime] ?? ''
}

/**
 * The extension an open sends (the editor module follows it), or null when no module reads the
 * file. Independent of `canOpenInApp`.
 */
export function sourceOpenExtension(
  source: Pick<UniworkSourceFile, 'extension' | 'name' | 'mimeType'>,
): string | null {
  const ext = rawExtensionOf(source)
  return OPEN_EXTENSIONS.has(ext) ? ext : null
}

/** the app can view this file here */
export function openable(source: SourceOpenFacts): boolean {
  return source.canOpenInApp === true && sourceOpenExtension(source) !== null
}

/**
 * What opening a source row does, decided in one place as the web's `sourceOpenAction`: a row that
 * is a document already is that document; else view only when the server and a module allow it;
 * else Download.
 */
export function sourceOpenAction(
  source: SourceOpenFacts & Pick<UniworkSourceFile, 'documentId'>,
): 'document' | 'office' | 'download' {
  if (source.documentId) return 'document'
  return openable(source) ? 'office' : 'download'
}

/** what the Documents list does with a failed open (contract 3.4) */
export type SourceOpenFailure =
  | { kind: 'gone' }
  | { kind: 'offline' }
  | { kind: 'too_large' }
  | { kind: 'notice'; error: UniworkDocErrorCode }
  | { kind: 'generic' }

/**
 * Map the shell's failure code of an open: a vanished file (toast + the list reloads), no
 * connection (toast + Try again), too big (toast + Download), a session / deployment / keystore /
 * permission problem (the notice bus, same sentences as opening a document), anything else (the
 * generic toast). An unknown code is the generic one.
 */
export function sourceOpenFailureOf(error: string): SourceOpenFailure {
  switch (error) {
    case 'not_found':
    case 'deleted':
      return { kind: 'gone' }
    case 'network':
    case 'timeout':
      return { kind: 'offline' }
    case 'too_large':
      return { kind: 'too_large' }
    case 'forbidden':
    case 'session_expired':
    case 'not_signed_in':
    case 'wrong_deployment':
    case 'keystore_locked':
      return { kind: 'notice', error }
    default:
      return { kind: 'generic' }
  }
}
