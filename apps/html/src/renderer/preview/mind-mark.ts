/**
 * What the Mind conversation of the open file says about the web (UNI-3062). The panel sets it,
 * the page view obeys it:
 *   'off'     the host has no Mind: the page previews as it always did
 *   'unknown' there is a Mind, its conversation is not read yet: the web is blocked
 *   'marked'  the conversation has read UniWork data: the web is blocked, for this file from now on
 *   'clean'   it has not: the page previews as it always did (unless the file was blocked before)
 */
export type MindMark = 'off' | 'unknown' | 'marked' | 'clean'
