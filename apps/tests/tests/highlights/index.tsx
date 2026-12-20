import { createReader } from "@prose-reader/core"
import {
  type Annotation,
  annotationsEnhancer,
} from "@prose-reader/enhancer-annotations"
import { BehaviorSubject } from "rxjs"
import { openFixtureBook } from "../fixtureBook"
import {
  getFileOfRequestedBook,
  TEXT_DIRECTION_BOOKS,
} from "../utils/scenarioBooks"

const HIGHLIGHT_BOOKS = {
  ...TEXT_DIRECTION_BOOKS,
  "ruby-ltr": "accessible_epub_3-ruby-ltr.epub",
  "ruby-vertical-rl": "accessible_epub_3-ruby-vertical-rl.epub",
}

/**
 * A reader that shows the app's annotations as highlights, and nothing else:
 * nothing observes the taps on them.
 */
async function run() {
  const annotations$ = new BehaviorSubject<Annotation[]>([])

  const reader = annotationsEnhancer(createReader)({
    ...(await openFixtureBook(getFileOfRequestedBook(HIGHLIGHT_BOOKS, "ltr"))),
    pageTurnAnimation: "none",
    layoutLayerTransition: false,
    annotations: { annotations$ },
  })

  const container = document.getElementById(`app`)

  if (!container) throw new Error("the page has no app element")

  reader.mount(container)

  // @ts-expect-error export for debug
  window.reader = reader
  // @ts-expect-error export for the specs, which set the app's annotations
  window.annotations$ = annotations$
}

run()
