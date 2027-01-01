// The mark of the way a file or document arrived: a module's glyph, or a building for a share.

export type SourceGlyphKind = 'chat' | 'meeting' | 'email' | 'task' | 'share'

const SOURCE_ICON_NAMES: Record<SourceGlyphKind, string> = {
  chat: 'message-square',
  meeting: 'video',
  email: 'mail',
  task: 'square-check-big',
  share: 'building-complex',
}

/** the web module glyphs (lucide MessageSquare, Video, Mail, SquareCheckBig, BuildingComplex) */
export function SourceGlyph({ source }: { source: SourceGlyphKind }) {
  return (
    <svg
      data-icon={SOURCE_ICON_NAMES[source]}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {source === 'chat' && (
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      )}
      {source === 'meeting' && (
        <>
          <path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />
          <rect x="2" y="6" width="14" height="12" rx="2" />
        </>
      )}
      {source === 'email' && (
        <>
          <rect x="2" y="4" width="20" height="16" rx="2" />
          <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
        </>
      )}
      {source === 'task' && (
        <>
          <path d="M21 10.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12.5" />
          <path d="m9 11 3 3L22 4" />
        </>
      )}
      {source === 'share' && (
        <>
          <path d="M10 12h4" />
          <path d="M10 8h4" />
          <path d="M14 21v-3a2 2 0 0 0-4 0v3" />
          <path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2" />
          <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
        </>
      )}
    </svg>
  )
}
