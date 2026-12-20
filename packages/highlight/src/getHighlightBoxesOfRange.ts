import { getNextNodeInDocumentOrder } from "@prose-reader/core"

/**
 * The elements a highlight paints by their own box rather than line by line,
 * when the range selects them whole. An `svg` or a `math` that holds text is
 * one too: that text is part of a drawing, not of the lines around it.
 */
const ELEMENTS_PAINTED_BY_THEIR_BOX = new Set([
  "audio",
  "canvas",
  "embed",
  "iframe",
  "img",
  "math",
  "object",
  "svg",
  "video",
])

export type HighlightBox = {
  left: number
  top: number
  right: number
  bottom: number
}

type ContentBox = { kind: "text" | "element"; box: HighlightBox }

type Span = { start: number; end: number }

type LineAxes = {
  across: (box: HighlightBox) => Span
  along: (box: HighlightBox) => Span
}

const HORIZONTAL_LINE_AXES: LineAxes = {
  across: ({ top, bottom }) => ({ start: top, end: bottom }),
  along: ({ left, right }) => ({ start: left, end: right }),
}

const VERTICAL_LINE_AXES: LineAxes = {
  across: ({ left, right }) => ({ start: left, end: right }),
  along: ({ top, bottom }) => ({ start: top, end: bottom }),
}

/** A `CDATASection` is a `Text` node too, and lays out its text the same. */
const isTextNode = (node: Node): node is Text =>
  node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE

const isElement = (node: Node): node is Element =>
  node.nodeType === Node.ELEMENT_NODE

const getFirstNodeOfRange = ({ startContainer, startOffset }: Range) =>
  isTextNode(startContainer)
    ? startContainer
    : (startContainer.childNodes.item(startOffset) ??
      getNextNodeInDocumentOrder(startContainer, { skipDescendants: true }))

/** `null` when the range runs to the end of its document. */
const getFirstNodeAfterRange = ({ endContainer, endOffset }: Range) =>
  endContainer.childNodes.item(endOffset) ??
  getNextNodeInDocumentOrder(endContainer, { skipDescendants: true })

/** `node`, when the highlight of `range` paints it whole by its box. */
const getElementPaintedWhole = (node: Node, range: Range) => {
  if (!isElement(node) || !ELEMENTS_PAINTED_BY_THEIR_BOX.has(node.localName))
    return undefined

  /**
   * The walk of `measureContentOfRange` reaches no element that holds the
   * start of `range`, so only its end can be inside `node`.
   */
  const isSelectedWhole = !node.contains(range.endContainer)

  return isSelectedWhole ? node : undefined
}

const toContentBoxes = (kind: ContentBox["kind"], rects: DOMRectList) =>
  Array.from(rects)
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map(
      ({ left, top, right, bottom }): ContentBox => ({
        kind,
        box: { left, top, right, bottom },
      }),
    )

/**
 * The boxes of the content of `range`, in document order: those of the text
 * it covers, measured one text node at a time, and those of the elements it
 * paints whole.
 */
const measureContentOfRange = (range: Range) => {
  const contentBoxes: ContentBox[] = []
  const textRange = range.cloneRange()
  const firstNodeAfterRange = getFirstNodeAfterRange(range)
  let node: Node | null = getFirstNodeOfRange(range)

  while (node && node !== firstNodeAfterRange) {
    if (isTextNode(node)) {
      textRange.setStart(
        node,
        node === range.startContainer ? range.startOffset : 0,
      )
      textRange.setEnd(
        node,
        node === range.endContainer ? range.endOffset : node.length,
      )
      contentBoxes.push(...toContentBoxes("text", textRange.getClientRects()))
    }

    const elementPaintedWhole = getElementPaintedWhole(node, range)

    if (elementPaintedWhole) {
      contentBoxes.push(
        ...toContentBoxes("element", elementPaintedWhole.getClientRects()),
      )
    }

    node = getNextNodeInDocumentOrder(node, {
      skipDescendants: !!elementPaintedWhole,
    })
  }

  return contentBoxes
}

const getLengthOfSpan = ({ start, end }: Span) => end - start

/** Negative when the spans do not meet: minus the gap between them. */
const getOverlapOfSpans = (first: Span, second: Span) =>
  Math.min(first.end, second.end) - Math.max(first.start, second.start)

const getBoxAroundBoth = (
  first: HighlightBox,
  second: HighlightBox,
): HighlightBox => ({
  left: Math.min(first.left, second.left),
  top: Math.min(first.top, second.top),
  right: Math.max(first.right, second.right),
  bottom: Math.max(first.bottom, second.bottom),
})

type IndexedBox = { box: HighlightBox; index: number }
type TextFragment = IndexedBox & { across: Span; along: Span }
type TextLine = { across: Span; fragments: TextFragment[] }

/** A drop cap must stay apart from the lines beside it. */
const isOnSameLine = (a: Span, b: Span) =>
  getOverlapOfSpans(a, b) >=
  Math.max(getLengthOfSpan(a), getLengthOfSpan(b)) / 2

const groupTextByLine = (fragments: TextFragment[]) => {
  const lines: TextLine[] = []
  let activeLines: TextLine[] = []

  for (const fragment of fragments.sort(
    (a, b) => a.across.start - b.across.start,
  )) {
    activeLines = activeLines.filter(
      ({ across }) => across.end > fragment.across.start,
    )
    const line = activeLines.find(({ across }) =>
      isOnSameLine(across, fragment.across),
    )

    if (line) {
      line.fragments.push(fragment)
    } else {
      const newLine = { across: fragment.across, fragments: [fragment] }
      lines.push(newLine)
      activeLines.push(newLine)
    }
  }

  return lines
}

const joinFragmentsAlongLine = ({ fragments }: TextLine) => {
  const boxes: IndexedBox[] = []
  let current: IndexedBox | undefined
  let furthestFragment: TextFragment | undefined

  for (const fragment of fragments.sort(
    (a, b) => a.along.start - b.along.start,
  )) {
    // Small gaps can be inline padding; a larger one separates columns.
    if (
      current &&
      furthestFragment &&
      getOverlapOfSpans(furthestFragment.along, fragment.along) >=
        -Math.min(
          getLengthOfSpan(furthestFragment.across),
          getLengthOfSpan(fragment.across),
        )
    ) {
      current.box = getBoxAroundBoth(current.box, fragment.box)
      current.index = Math.min(current.index, fragment.index)
      if (fragment.along.end > furthestFragment.along.end) {
        furthestFragment = fragment
      }
    } else {
      current = { box: fragment.box, index: fragment.index }
      furthestFragment = fragment
      boxes.push(current)
    }
  }

  return boxes
}

/**
 * The boxes a highlight of `range` paints, in the coordinates of its
 * document's own viewport, as `getClientRects()` measures them: one for each
 * line of the text it covers, from its first to its last character there, and
 * one for each element of `ELEMENTS_PAINTED_BY_THEIR_BOX` that it selects
 * whole. No two of them overlap, as long as the lines of the text do not.
 *
 * `Range.getClientRects()` cannot give them: it also gives the box of each
 * element that the range selects whole, such as a paragraph, with the blank
 * space beside its lines
 * (https://drafts.csswg.org/cssom-view/#dom-range-getclientrects).
 */
export const getHighlightBoxesOfRange = (
  range: Range,
  { isUsingVerticalWriting }: { isUsingVerticalWriting: boolean },
) => {
  const lineAxes = isUsingVerticalWriting
    ? VERTICAL_LINE_AXES
    : HORIZONTAL_LINE_AXES
  const highlightBoxes: HighlightBox[] = []
  let textFragments: TextFragment[] = []

  const appendTextBoxes = () => {
    const textBoxes = groupTextByLine(textFragments)
      .flatMap(joinFragmentsAlongLine)
      .sort((a, b) => a.index - b.index)

    for (const { box } of textBoxes) highlightBoxes.push(box)
    textFragments = []
  }

  for (const [index, { box, kind }] of measureContentOfRange(range).entries()) {
    if (kind === "element") {
      appendTextBoxes()
      highlightBoxes.push(box)
    } else {
      textFragments.push({
        box,
        index,
        across: lineAxes.across(box),
        along: lineAxes.along(box),
      })
    }
  }

  appendTextBoxes()

  return highlightBoxes
}
