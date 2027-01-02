/**
 * HostIO: everything a session handler needs from the environment it runs in — file
 * pickers, message boxes, the system clipboard, recent files and the save target.
 *
 * Electron main implements it with dialog/clipboard/nativeImage (main/electron-host-io.ts);
 * the web frame implements it with file inputs, the Clipboard API, in-frame dialogs and the
 * host's save requests. MemoryHostIO (memory-host-io.ts) is the scripted test double.
 */
import type { OpenedPptx } from '@genoffice/pptx-engine'
import type { Session } from './state'

/** A file the user picked. `path` is set only where the host has a file system path. */
export interface PickedFile {
  bytes: Uint8Array
  /** File name as shown to the user (media elements keep it as their name) */
  name: string
  /** Lower-case extension without the dot */
  ext: string
  path?: string
}

/** 'insert' = Insert Picture / picture fill / background image; 'replace' = Change Picture. */
export type ImagePickPurpose = 'insert' | 'replace'
export type MediaPickKind = 'video' | 'audio' | 'model3d'

/** A modal message box; the host answers with the index of the chosen button. */
export interface HostMessageBox {
  type: 'warning' | 'question' | 'info'
  message: string
  detail: string
  buttons: string[]
  defaultId?: number
  cancelId?: number
}

export interface HostClipboard {
  /** Write an app marker format (optionally carrying `value`, e.g. the copy's token): an
   *  external copy overwrites it, so paste can tell which copy is newer */
  writeMarker(format: string, value?: string): void
  /** Our marker format is still on the system clipboard (and carries `value`, when given) */
  hasMarker(format: string, value?: string): boolean
  /** Clipboard image as PNG bytes, or null when the clipboard holds no image */
  readImagePng(): Uint8Array | null
  /** Cheap probe: an image is on the clipboard (no decode) */
  hasImage(): boolean
  readText(): string
}

export interface SaveGate {
  write: boolean
  fireHook: boolean
  captured?: true
}

export interface HostIO {
  pickImage(purpose: ImagePickPurpose): Promise<PickedFile | null>
  pickMedia(kind: MediaPickKind): Promise<PickedFile | null>
  /** Bytes of a file the renderer named by path (a file dropped on the canvas) */
  readPath(path: string): Promise<Uint8Array>
  /** Natural pixel size of a picked image (null when the host cannot decode it) */
  imageSize(file: PickedFile): Promise<{ width: number; height: number } | null>
  /** Poster frame for a picked video / 3D model; undefined = the element draws a solid placeholder */
  readMediaPoster(
    file: PickedFile,
    kind: 'video' | 'model3d',
  ): Promise<{ bytes: Uint8Array; ext: string } | undefined>
  confirm(box: HostMessageBox): Promise<number>
  clipboard: HostClipboard
  recent(): Promise<string[]>
  /**
   * G8-02: author name written into a new comment for the document at `path`
   * (the host's single source: the signed-in UniWork display name for a bound
   * document, else the neutral "User" constant — never the OS account name).
   */
  commentAuthor(path?: string | null): string
  /**
   * G5-03a: the shell locked this open working copy (the server revoked or
   * deleted the document), so Save As refuses it before a picker opens. Absent =
   * never locked: the web host leaves it undefined and a plain local file is
   * never locked.
   */
  isLocked?(path: string): boolean
  saveTarget: {
    /** Target for the first save of an untitled deck (the desktop lands it in the drafts folder) */
    untitled(): string
    /** Save As target; null = the user canceled */
    saveAs(currentPath: string, defaultName: string): Promise<string | null>
    /**
     * Desktop only: the deck at `currentPath` is a converted copy of a legacy .ppt
     * (a temp .pptx). Its explicit Save is a Save As suggested at the returned path.
     */
    convertedSaveAs?(currentPath: string): string | undefined
  }
  /** Serialize the deck to `target` (throws on failure; the handler reports it) */
  writeDeck(opened: OpenedPptx, target: string, exclusive?: boolean): Promise<void>
  /**
   * Bookkeeping after publication: 'untitled' when the draft first landed,
   * 'save' / 'saveAs' after a successful write (recent list,
   * recovery copies, attached windows).
   */
  saved(event: SaveEvent): Promise<void>
  /**
   * Desktop UniWork seam (absent elsewhere = always write, no hook): may this save write
   * `targetPath`, and does it count as the user's explicit Save of the open document?
   */
  saveGate?(input: SaveGateInput): SaveGate
  /** Desktop UniWork seam: an explicit user Save wrote the open document's own path */
  userSaved?(path: string): void
  /** Desktop UniWork seam: the save the shell asked for at an account change is written */
  captured?(path: string): void
  /** Asks the OS for the microphone where it gates it (macOS); absent = true. */
  microphoneAccess?(): Promise<boolean>
}

export interface SaveGateInput {
  kind: 'save' | 'save-as'
  /** 'auto' = AutoSave pass; 'user' = explicit Save */
  origin: 'user' | 'auto'
  currentPath: string | null
  targetPath: string
}

export interface SaveEvent {
  kind: 'untitled' | 'save' | 'saveAs'
  session: Session
  path: string
  /** Save As only: the path the session had before the write */
  previousPath?: string
}

/** What every session handler receives: the calling client and its host. */
export interface HandlerContext {
  clientId: number
  host: HostIO
}
