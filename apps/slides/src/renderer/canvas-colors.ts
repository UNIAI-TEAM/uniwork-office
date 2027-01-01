/** Canvas editing chrome. Redaction marks stay legible over document content in either UI theme. */
export const CANVAS_COLORS = {
  marquee: {
    fill: 'rgba(64,128,255,0.08)',
    stroke: '#4080ff',
  },
  redactFrame: {
    stroke: 'rgba(0,0,0,0.55)',
    chip: 'rgba(0,0,0,0.55)',
    label: '#ffffff',
  },
  /** the outline of the selection handles, and the edge of a white selection frame: dark next
   * to white reads on any slide */
  selectionEdge: {
    stroke: '#232425',
  },
} as const
