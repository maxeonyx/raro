// Where everything goes on the squares. One letter is one square wide and a row
// is two squares tall. Nothing here touches the page.

/** Writing starts here, after room for an `= `. */
export const START = 2
/** What spills over starts a little further in. */
const SPILL = 4
/** With less room than this left on a row, the next step starts a row of its own. */
const ROOM = 10
/** A longer total than this is folded until somebody asks for the rest. */
const FOLD = 4

const KEEPS_ITS_TOTAL = /^(as|each|try|fn)\b|^print$/

/** The words of a value, in an order that doesn't depend on how it was written. */
function words(text) {
  const all = text.replace(/["']/g, "'").split(/[\s,]+/).filter(word => word !== '')
  return (text.startsWith('[') ? all.sort() : all).join(' ')
}

/** Plain sums the way school does them: `*` and `/` before `+` and `-`. */
function schoolSays(first, rest) {
  const terms = [first]
  for (const [sign, number] of rest) {
    if (sign === '+') terms.push(number)
    else if (sign === '-') terms.push(-number)
    else if (sign === '*') terms.push(terms.pop() * number)
    else if (sign === '/') terms.push(terms.pop() / number)
    else terms.push(terms.pop() % number)
  }
  return terms.reduce((a, b) => a + b)
}

/** The first step where school would say something else. */
function markedWrong(text, steps) {
  let sum
  for (const step of steps) {
    const written = text.slice(step.start, step.end)
    if (step.fresh) sum = /^\d+(\.\d+)?$/.test(written) ? { first: Number(written), rest: [] } : undefined
    else if (sum && step.kind === 'a number') {
      const [, sign, number] = written.match(/^([-+*/%])\s*(\d+(?:\.\d+)?)$/) ?? []
      sum = sign && { ...sum, rest: [...sum.rest, [sign, Number(number)]] }
      if (sum && schoolSays(sum.first, sum.rest) !== Number(step.value)) return step
    } else sum = undefined
  }
}

/** Some steps share a place: `fn foo { … }` makes a function and then names it. */
export function onePerPlace(steps) {
  return steps
    .map((step, i) => (steps[i - 1]?.end === step.end ? { ...step, fresh: steps[i - 1].fresh } : step))
    .filter((step, i) => step.end !== steps[i + 1]?.end)
}

/**
 * Where each step ends, and what to write there. A step with a `total` ends its
 * row: what comes next goes after the total, or under it when that is a new sum.
 */
export function stops(text, steps) {
  const wrong = markedWrong(text, steps)
  const found = []
  let printed = []
  let before
  let held
  steps.forEach((step, i) => {
    const written = text.slice(step.start, step.end)
    const rest = text.slice(step.end)
    printed.push(...step.printed)

    const isOwnTotal = step.fresh ? words(written) === words(step.value) : KEEPS_ITS_TOTAL.test(written) && before?.kind !== 'a fault'
    const isSilent = ['a fault', 'nothing', 'a function'].includes(step.kind) || isOwnTotal
    let total = isSilent ? undefined : step.value
    if (written === ';') total = held
    held = undefined
    before = step

    // `;` stays with what it ends.
    if (text.slice(steps[i + 1]?.start, steps[i + 1]?.end) === ';') {
      held = total
      return
    }
    // Something stuck straight on, as in `box.w`, is written before you'd stop.
    if (/^[^\s+*/%<>=!;]/.test(rest)) return
    // An `else` may be coming, and it belongs beside its `if`.
    const mayGoOn = /^if\b/.test(written) && /^\s+(e|el|els)?$/.test(rest)
    found.push({
      at: mayGoOn ? text.length : step.end,
      total,
      printed,
      isError: step.kind === 'an Error',
      isMarked: step === wrong,
      isOver: written === ';' || (steps[i + 1]?.fresh ?? /^[^\S\n]*(#.*)?\n\s*([^-+*/%<>=!.\s]|$)/.test(rest)),
      startsOver: written === ';',
    })
    printed = []
  })
  return found
}

/** The old stops, moved along with the writing beside them. The ones inside a change are gone. */
export function carry(text, old) {
  const most = Math.min(text.length, old.text.length)
  let before = 0
  while (before < most && text[before] === old.text[before]) before++
  let after = 0
  while (after < most - before && text.at(-1 - after) === old.text.at(-1 - after)) after++
  const grown = text.length - old.text.length
  return old.stops.flatMap(stop => {
    if (stop.at <= before) return [stop]
    return after > 0 && stop.at >= old.text.length - after ? [{ ...stop, at: stop.at + grown }] : []
  })
}

/** How far it got: a fault that a `try` caught is behind it. */
export const reachedIn = steps => steps.findLast(step => step.kind !== 'a fault')?.end ?? 0

/**
 * After a fault nothing is known any more. The old stops stay there, looking
 * rubbed out, so that nothing jumps while you mend it.
 */
export function withStale(steps, known, carried) {
  const reached = reachedIn(steps)
  const stale = carried.filter(stop => stop.at > reached).map(stop => ({ ...stop, isStale: true }))
  return [...known.filter(stop => stop.at <= reached), ...stale]
}

/** Breaks text into lines, between words where it can. */
function wrap(text, width) {
  const lines = ['']
  for (let word of text.split(/(?<=\s)/)) {
    if (lines.at(-1).length + word.trimEnd().length > width && lines.at(-1) !== '') lines.push('')
    while (word.trimEnd().length > width) {
      lines[lines.length - 1] = word.slice(0, width)
      word = word.slice(width)
      lines.push('')
    }
    lines[lines.length - 1] += word
  }
  return lines
}

/** The place in the text nearest to a point on the paper. */
export function nearest(pens, row, col) {
  let best = { far: Infinity, at: 0 }
  pens.forEach((pen, at) => {
    const far = Math.abs(pen.row - row) * 1000 + Math.abs(pen.col - col)
    if (far < best.far) best = { far, at }
  })
  return best.at
}

/** The same, but anywhere below the writing is the end of it. */
export const pointedAt = (pens, row, col) => (row > pens.at(-1).row + 0.5 ? pens.length - 1 : nearest(pens, row, col))

const segmenter = new Intl.Segmenter()
/** What a reader would call letters: an emoji is one, however it's stored. */
export function lettersOf(text) {
  // Nearly everything is plain, and that needs no dictionary.
  if (/^[\x00-\x7f]*$/.test(text)) return [...text].map((letter, at) => ({ letter, at }))
  return [...segmenter.segment(text)].map(({ segment, index }) => ({ letter: segment, at: index }))
}

/**
 * Lays the writing out. `letters` says where each letter is drawn, `pens` where
 * the pen stands before each place in the text, and `totals` what is written for you.
 */
export function layout(text, stops, cols, unfolded = new Set()) {
  const letters = []
  const pens = []
  const totals = []
  const waiting = [...stops]
  let pen = { row: 0, col: START }

  const write = (stop, kind, row, all) => {
    const isFolded = all.length > FOLD && !unfolded.has(stop.at)
    const lines = isFolded ? all.slice(0, FOLD - 1) : all
    totals.push({ ...stop, kind, row, lines, isFolded })
    return row + lines.length + (isFolded ? 1 : 0)
  }

  /** Writes what a stop has to say. Then the row `under` it is free, and `next` is where to carry on. */
  const say = (stop, isGlued) => {
    let under = pen.row + 1
    if (stop.printed.length > 0) {
      under = write(stop, 'printed', under, stop.printed.flatMap(text => text.split('\n')).flatMap(text => wrap(text, cols - START)))
    } else if (stop.total === undefined && !stop.startsOver) {
      if (isGlued) return { under, next: pen }
      const next = { row: pen.row, col: pen.col + 1 }
      return { under, next: cols - next.col < ROOM ? { row: under, col: SPILL } : next }
    }
    let next = { row: under, col: START }
    if (stop.total !== undefined) {
      under = write(stop, 'total', under, wrap(stop.total, cols - START))
      const { lines, isFolded } = totals.at(-1)
      next = { row: under - 1, col: START + lines.at(-1).trimEnd().length + 1 }
      if (isFolded || cols - next.col < ROOM) next = { row: under, col: SPILL }
      if (stop.startsOver) next = { row: under, col: START }
    }
    return { under, next }
  }

  for (const { letter, at } of lettersOf(text)) {
    pens[at] = pen
    const isNewLine = /\n$/.test(letter)
    const isSpace = /^\s/.test(letter)
    let under = pen.row + 1
    if (waiting[0]?.at === at) {
      const said = say(waiting.shift(), !isSpace)
      under = said.under
      if (isSpace) letters.push({ letter, at, ...pen, width: 0 })
      if (!isNewLine) pen = said.next
      if (isSpace && !isNewLine) continue
    }
    if (isNewLine) {
      pen = { row: under, col: START }
      continue
    }
    const width = letter === '\t' ? 2 : Math.min(letter.length, 2)
    if (!isSpace) {
      const isWordStart = at === 0 || /\s/.test(text[at - 1])
      const word = isWordStart ? text.slice(at, waiting[0]?.at).match(/^\S+/)[0].length : width
      if (pen.col + word > cols && pen.col > SPILL && isWordStart) pens[at] = pen = { row: pen.row + 1, col: SPILL }
      else if (pen.col + width > cols) pen = { row: pen.row + 1, col: SPILL }
    }
    letters.push({ letter, at, ...pen, width })
    pen = { row: pen.row, col: Math.min(pen.col + width, cols) }
  }
  pens[text.length] = pen
  const rows = waiting[0]?.at === text.length ? say(waiting[0]).under : pen.row + 1
  return { letters, pens, totals, rows }
}
