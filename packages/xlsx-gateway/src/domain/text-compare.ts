/// Segment-aware text ordering shared by the sheet sort engine and the Univer
/// sort adapter.
///
/// Each string is split into maximal Han and non-Han runs. Runs are compared
/// lexicographically: at the same position a non-Han run sorts before a Han
/// run, within a run the profile's rule decides (pinyin for Han runs; the
/// rule the caller used before for all others, so text without Han characters
/// sorts as it did). Comparing run keys in sequence is a strict total order, so
/// mixed Latin/Han columns cannot form the A < B < C < A cycle that a pairwise
/// "both Han?" gate produces.

const CJK_IDEOGRAPH = /\p{Ideographic}/u

const PINYIN_LOCALES = 'zh-Hans-CN'

type TextCompare = (a: string, b: string) => number

interface CompareProfile {
  numeric: boolean
  normalize: (value: string) => string
  han: TextCompare
  nonHan: TextCompare
}

function collate(locale: string | undefined, numeric: boolean): TextCompare {
  return new Intl.Collator(locale, { numeric, sensitivity: 'base' }).compare
}

/// Engine profile: natural numeric order (2 before 10), punctuation kept,
/// matching the pre-existing sort engine comparator.
const ENGINE_PROFILE: CompareProfile = {
  numeric: true,
  normalize: (value) => value,
  han: collate(PINYIN_LOCALES, true),
  nonHan: collate(undefined, true),
}

/// Toolbar profile: Univer's built-in text rule (lower case, hyphens and
/// apostrophes ignored, code units compared), with pinyin for Han runs. A
/// collator here would reorder accented text such as Vietnamese.
const TOOLBAR_PROFILE: CompareProfile = {
  numeric: false,
  normalize: (value) => value.toLocaleLowerCase().replace(/[-']/g, ''),
  han: collate(PINYIN_LOCALES, false),
  nonHan: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
}

interface TextRun {
  han: boolean
  text: string
}

function splitRuns(value: string): TextRun[] {
  const runs: TextRun[] = []
  let text = ''
  let han: boolean | null = null
  for (const char of value) {
    const charIsHan = CJK_IDEOGRAPH.test(char)
    if (han === null) {
      han = charIsHan
    } else if (charIsHan !== han) {
      runs.push({ han, text })
      text = ''
      han = charIsHan
    }
    text += char
  }
  if (han !== null) runs.push({ han, text })
  return runs
}

/// Whether `shorter` compares equal to the leading code points of `longer`
/// that have the same code-point length as `shorter`.
function isComparePrefix(shorter: string, longer: string, profile: CompareProfile): boolean {
  const shorterPoints = Array.from(shorter)
  const longerPoints = Array.from(longer)
  if (shorterPoints.length === 0 || shorterPoints.length >= longerPoints.length) return false
  // With numeric collation, extending a trailing digit run by another digit
  // would split one number in two (1 vs 12). Defer to the numeric collator
  // instead of treating the shorter run as a script-boundary prefix.
  if (
    profile.numeric &&
    /\d$/.test(shorter) &&
    /^\d/.test(longerPoints[shorterPoints.length] ?? '')
  ) {
    return false
  }
  const prefix = longerPoints.slice(0, shorterPoints.length).join('')
  return profile.nonHan(shorter, prefix) === 0
}

/// Compare two non-Han runs, refining the prefix order at a run boundary that
/// hides the real script divergence.
function compareNonHanRuns(
  runA: TextRun,
  runB: TextRun,
  runsA: TextRun[],
  runsB: TextRun[],
  index: number,
  profile: CompareProfile,
): number {
  const order = profile.nonHan(runA.text, runB.text)
  if (order === 0) return 0

  // A prefix run ranks first, but if that shorter run is itself followed by a
  // Han run while the longer run still continues in non-Han characters, the two
  // strings actually diverge at a non-Han/Han boundary. Non-Han sorts first
  // there, so the longer-run string wins. When the shorter run ends its own
  // string the ordinary shorter-prefix order is correct.
  if (isComparePrefix(runA.text, runB.text, profile) && runsA[index + 1]?.han === true) return 1
  if (isComparePrefix(runB.text, runA.text, profile) && runsB[index + 1]?.han === true) return -1
  return order
}

function compareRuns(a: string, b: string, profile: CompareProfile): number {
  // Normalize before segmentation so an ignored hyphen/apostrophe never leaves
  // its own run slot between Han runs (mirrors Univer's removeStringSymbol).
  const runsA = splitRuns(profile.normalize(a))
  const runsB = splitRuns(profile.normalize(b))
  const shared = Math.min(runsA.length, runsB.length)
  for (let i = 0; i < shared; i += 1) {
    const runA = runsA[i]
    const runB = runsB[i]
    if (!runA || !runB) continue
    if (runA.han !== runB.han) return runA.han ? 1 : -1
    const order = runA.han
      ? profile.han(runA.text, runB.text)
      : compareNonHanRuns(runA, runB, runsA, runsB, i, profile)
    if (order !== 0) return order
  }
  return runsA.length - runsB.length
}

export function hasCjkIdeograph(value: string): boolean {
  return CJK_IDEOGRAPH.test(value)
}

/// Ascending comparison for the sort engine: natural numeric order inside runs.
/// Negative when `a` sorts before `b`; the caller owns ascending/descending.
export function compareSortTextAsc(a: string, b: string): number {
  return compareRuns(a, b, ENGINE_PROFILE)
}

/// Ascending comparison for the Univer toolbar path: lexical digits and
/// hyphen/apostrophe stripping, as the built-in comparator does.
export function compareToolbarTextAsc(a: string, b: string): number {
  return compareRuns(a, b, TOOLBAR_PROFILE)
}
