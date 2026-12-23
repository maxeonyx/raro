import { strokesOf } from './hand.js'
import { interpreter } from './interpreter.js'
import { START, carry, layout, lettersOf, nearest, onePerPlace, pointedAt, reachedIn, stops, withStale } from './layout.js'
import { add, offer, rubOut, takenOff, wordsIn } from './offers.js'

const $ = id => document.getElementById(id)
const [paper, ink, pen, note, offers, spoken, rubber] = ['paper', 'ink', 'pen', 'note', 'offers', 'spoken', 'rubber'].map($)
const layers = Object.fromEntries(['chosen', 'rules', 'totals', 'letters', 'faults'].map(name => [name, $(name)]))
const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches
const hasKeys = matchMedia('(hover: hover) and (pointer: fine)').matches

// The paper is measured in units: a square is 10 of them, and a row is 20.

const UNIT = 10
const ROW = 20
/** Squares to the left of the writing, and rows above it. */
const MARGIN = 3
const TOP = 1

const xOf = col => (MARGIN + col) * UNIT
const yOf = row => (TOP + row) * ROW

let square = 20
let cols = 22

function measure() {
  square = parseFloat(getComputedStyle(pen).lineHeight) / 2
  // However narrow the page is, there has to be room to write a word.
  cols = Math.max(Math.floor(paper.clientWidth / square) - MARGIN, 12)
  $('scale').setAttribute('transform', `scale(${square / UNIT})`)
}

function place(element, { row, col, top = row * 2 }, squares) {
  element.style.left = `${(MARGIN + col) * square}px`
  element.style.top = `${(TOP * 2 + top) * square}px`
  if (squares !== undefined) element.style.width = `${squares * square}px`
}

// The interpreter

const runWasm = interpreter(Uint8Array.from(atob($('wasm').textContent), c => c.charCodeAt(0)))
/** One seed for a visit, so that a set only comes out in a new order when it is a new set. */
const seed = crypto.getRandomValues(new Uint32Array(1))[0]

function run(text) {
  try {
    const result = runWasm(text, seed)
    return { ...result, steps: onePerPlace(result.steps) }
  } catch (error) {
    // The browser gives a page only so much stack or memory, and some give less than others.
    const message = 'This went too deep, or got too big, for your browser.'
    const fault = { start: 0, end: text.length, unfinished: false, message, help: 'Give it a way to stop, or try something smaller.' }
    console.warn(error)
    return { steps: [], names: [], fault }
  }
}

/** The writing is still there tomorrow, unless this browser won't let a page keep anything. */
const book = {
  read() {
    try {
      return localStorage.getItem('raro')
    } catch (error) {
      console.warn(error)
      return null
    }
  },
  write(text) {
    try {
      localStorage.setItem('raro', text)
    } catch (error) {
      console.warn(error)
    }
  },
}

// Drawing

const SVG = 'http://www.w3.org/2000/svg'
function draw(name, attributes, ...children) {
  const element = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
  element.append(...children)
  return element
}

const wobble = size => ((Math.random() - 0.5) * size).toFixed(3)

/** One letter in its square, written from `from` milliseconds on, for `long`. */
function letterNode(letter, from, long) {
  const strokes = strokesOf(letter)
  const isWritten = from !== undefined && !isStill
  const marks = strokes.map((d, i) => {
    const mark = draw('path', { d, pathLength: 1 })
    if (isWritten) mark.style.cssText = `--from: ${from + (long * i) / strokes.length}ms; --long: ${long / strokes.length}ms`
    return mark
  })
  // No two are quite the same, or it would look printed.
  const shaky = `translate(${wobble(0.7)} ${wobble(0.7)}) rotate(${wobble(5)} 5 10) scale(${1 + Number(wobble(0.07))} ${1 + Number(wobble(0.06))})`
  if (marks.length === 0) return draw('text', { x: 5 * Math.min(letter.length, 2), y: 15, class: 'foreign' }, letter)
  return draw('g', { transform: shaky, class: isWritten ? 'written' : '' }, ...marks)
}

/** A line of writing, with each letter in its own square. */
function lineNodes(line, col, row, from, long) {
  return lettersOf(line).flatMap(({ letter, at }) => {
    if (/^\s/.test(letter)) return []
    const start = from === undefined ? undefined : from + at * long
    return [draw('g', { transform: `translate(${xOf(col + at)} ${yOf(row)})` }, letterNode(letter, start, long * 1.6))]
  })
}

/** How long to spend on each of so many letters, so that no line takes for ever. */
const pace = (count, each, most) => Math.min(each, most / Math.max(count, 1))

let drawnLetters = []

/** Letters that were there already keep their nodes, wherever they are now. */
function drawLetters({ letters }, { start, end, fault }, delay) {
  const isSame = (a, b) => a?.letter === b?.letter
  const old = drawnLetters
  const most = Math.min(old.length, letters.length)
  let before = 0
  while (before < most && isSame(old[before], letters[before])) before++
  let after = 0
  while (after < most - before && isSame(old.at(-1 - after), letters.at(-1 - after))) after++
  for (const { node } of old.slice(before, old.length - after)) node?.remove()

  const added = letters.length - after - before
  const each = pace(added, 34, 380)
  drawnLetters = letters.map((letter, i) => {
    const isOld = i < before || i >= letters.length - after
    const kept = isOld ? old[i < before ? i : i - letters.length + old.length].node : undefined
    const node = kept ?? (letter.width === 0 || /^\s/.test(letter.letter)
      ? undefined
      : draw('g', {}, letterNode(letter.letter, delay === undefined ? undefined : (i - before) * each, each * 1.6 + 30)))
    node?.setAttribute('transform', `translate(${xOf(letter.col)} ${yOf(letter.row)})`)
    node?.classList.toggle('skipped', fault !== null && letter.at >= start && !(letter.at >= fault.start && letter.at < end))
    return { ...letter, node }
  })
  layers.letters.append(...drawnLetters.flatMap(({ node }) => (node !== undefined && node.parentNode === null ? [node] : [])))
  return delay === undefined ? 0 : added * each
}

let drawnTotals = []

/** Two strokes, a tiny gap, and then what it comes to. */
function drawTotals({ totals }, delay) {
  const old = drawnTotals
  drawnTotals = totals.map((total, i) => {
    const same = old[i]
    const key = JSON.stringify([total.kind, total.lines, total.isFolded, total.isMarked])
    const place = `${total.at} ${total.row}`
    const isNew = same?.kind !== total.kind || same.at !== total.at
    let node = same?.key === key ? same.node : undefined
    if (node === undefined) {
      const from = delay === undefined ? undefined : delay + (isNew ? 190 : 0)
      const count = total.lines.join('').length
      const letters = total.lines.flatMap((line, n) =>
        total.kind === 'printed'
          ? [draw('text', { x: xOf(START), y: yOf(n) + 14.5, textLength: Math.max(line.length, 1) * UNIT, class: 'print' }, line)]
          : lineNodes(line, START, n, from === undefined ? undefined : from + n * 40, pace(count, 30, 260)))
      if (total.kind === 'total') letters.unshift(draw('g', { transform: `translate(${xOf(0)} ${yOf(0)})` }, letterNode('=', isNew ? delay : undefined, 150)))
      if (total.isMarked) letters.push(draw('g', { class: 'tick', transform: `translate(${xOf(-2.6)} ${yOf(0) - 1})` }, letterNode('✓', from === undefined ? undefined : from + 420, 260)))
      node = draw('g', {}, ...letters)
    }
    node.setAttribute('transform', `translate(0 ${total.row * ROW})`)
    node.setAttribute('class', `${total.kind} ${total.isError ? 'error' : ''} ${total.isStale ? 'stale' : ''}`)
    return { ...total, key, node, place }
  })
  const kept = new Set(drawnTotals.map(({ node }) => node))
  for (const { node } of old) if (!kept.has(node)) node.remove()
  for (const { node } of drawnTotals) if (node.parentNode === null) layers.totals.append(node)
}

const widthOf = lines => Math.max(...lines.map(line => line.length)) + START
/** A finished sum is ruled off with two lines, and a ruler. */
const ruled = (width, row) => [-1.6, 0.8].map(y => draw('path', { d: `M${xOf(-0.2)} ${yOf(row) + y}H${xOf(width + 0.3)}`, pathLength: 1 }))

function drawRules({ totals }) {
  const last = totals.at(-1)
  const over = totals.filter(total => total.isOver && total !== last && !total.isStale)
  const all = last?.isOver ? [...over, last] : over
  layers.rules.replaceChildren(...all.flatMap(({ row, lines, isFolded }) => ruled(isFolded ? START + 3 : widthOf(lines.slice(-1)), row + lines.length + (isFolded ? 1 : 0))))
}

/** A wavy line under what went wrong, on every row it's on. */
function drawFault({ letters }, fault) {
  const rows = Map.groupBy(letters.filter(({ at, width }) => at >= fault?.start && at < fault.end && width > 0), letter => letter.row)
  layers.faults.replaceChildren(...[...rows].map(([row, found]) => {
    const [from, to] = [xOf(found[0].col), xOf(found.at(-1).col + found.at(-1).width)]
    const waves = Math.max(1, Math.round((to - from) / 5))
    const wave = (to - from) / waves
    return draw('path', { d: `M${from} ${yOf(row) + 18.4}${`q${wave / 4} -2.6 ${wave / 2} 0t${wave / 2} 0`.repeat(waves)}`, pathLength: 1 })
  }))
}

function drawSelection({ letters }) {
  const { selectionStart: start, selectionEnd: end } = pen
  const isAny = document.activeElement === pen && start !== end
  const rows = isAny ? Map.groupBy(letters.filter(({ at }) => at >= start && at < end), letter => letter.row) : new Map()
  $('selection').replaceChildren(...[...rows].map(([row, found]) => {
    const [from, to] = [found[0].col, found.at(-1).col + Math.max(found.at(-1).width, 0.5)]
    return draw('rect', { x: xOf(from), y: yOf(row) + 1, width: (to - from) * UNIT, height: ROW - 2 })
  }))
}

// The page

const NOTHING = { steps: [], names: [], fault: null }
let now = NOTHING
let shown = { text: '', stops: [], ...layout('', [], 22) }
/** Everything met since the page opened. */
const seen = new Set()
/** The writing as each press of the rubber found it. It can come back while what's there is still its beginning. */
let rubbed = []
let unfolded = new Set()
let settling
/** How long the last run took. A slow one waits until the typing stops. */
let cost = 0

function calculate() {
  const started = performance.now()
  now = run(pen.value)
  cost = performance.now() - started
  // After the run, so that writing which takes the whole page down isn't there to do it again.
  book.write(pen.value)
}

/**
 * `how` is what changed the writing: `typed`, `tapped`, `keyed` for a button pressed
 * from the keyboard, or `opened` for none of them.
 */
function look(how) {
  clearTimeout(settling)
  const text = pen.value
  rubbed = rubbed.filter(before => before.startsWith(text) && before !== text)
  const isWaiting = how === 'typed' && cost > 25
  if (!isWaiting) calculate()
  const carried = carry(text, shown)
  const known = isWaiting ? carried : withStale(now.steps, stops(text, now.steps), carried)
  shown = { text, stops: known, ...layout(text, known, cols, unfolded) }

  const isButton = how === 'tapped' || how === 'keyed'
  const writing = drawLetters(shown, { start: Infinity, end: Infinity, fault: null }, how === 'opened' ? undefined : 0)
  drawTotals(shown, how === 'opened' ? undefined : isButton ? writing + 90 : 0)
  drawRules(shown)
  drawFault(shown, null)
  movePen()

  if (how === 'typed') {
    note.replaceChildren()
    offers.replaceChildren()
    settling = setTimeout(() => {
      if (isWaiting) look('settled')
      else settle(0)
    }, 550)
  } else settle(how === 'tapped' ? writing + 620 : 0)
  resize()
}

/** What can wait until you've stopped writing: what went wrong, and what could come next. */
function settle(delay) {
  const text = pen.value
  const { fault, steps } = now
  for (const word of wordsIn(text)) seen.add(word)
  const isWrong = fault !== null && !fault.unfinished

  if (isWrong) {
    const from = Math.min(fault.start, steps.find(step => step.start >= reachedIn(steps))?.start ?? Infinity)
    drawLetters(shown, { start: from, end: fault.end, fault }, undefined)
  }
  drawFault(shown, isWrong ? fault : null)
  const before = rubbed.findLast(before => takenOff(before, text) !== '')
  const gone = before === undefined ? '' : takenOff(before, text)
  writeOffers(offer(text, now, run, { seen, rubbed: gone }).map(idea => ({ idea, whole: idea === gone ? before : add(text, idea, now) })), delay)

  const [message, help] = isWrong ? [speak('', fault.message), speak('help', fault.help)] : []
  note.replaceChildren(...(isWrong ? [message, help] : []))
  note.style.setProperty('--delay', `${Math.max(0, delay - 420)}ms`)
  const under = Math.max(shown.rows * 2, ...[...offers.children].map(button => Number(button.dataset.bottom)))
  place(note, { col: START, top: isWrong ? under : 0 })

  const last = steps.at(-1)
  const isOwn = shown.totals.at(-1)?.at !== text.length
  spoken.textContent = isWrong ? `${fault.message} ${fault.help}` : last === undefined || isOwn ? '' : `= ${last.value}`
  resize()
}

/** Text with \`code\` in it. */
function speak(className, text) {
  const line = Object.assign(document.createElement('p'), { className })
  line.append(...text.split('`').map((part, i) => (i % 2 === 1 ? Object.assign(document.createElement('code'), { textContent: part }) : part)))
  return line
}

function button(className, label, { row, col, top }, width, height, press) {
  const button = Object.assign(document.createElement('button'), { className, type: 'button', ariaLabel: label })
  place(button, { row, col, top }, width)
  button.style.height = `${height * square}px`
  button.dataset.bottom = (top ?? row * 2) + height
  button.addEventListener('click', event => {
    // The next key writes, instead of pressing whatever comes to be here next.
    if (document.activeElement === button) pen.focus({ preventScroll: true })
    press(event.detail === 0 ? 'keyed' : 'tapped')
  })
  return button
}

/** Each is drawn just where it would be written, or straight below when that is taken. */
function writeOffers(ideas, delay) {
  const text = pen.value
  const last = shown.totals.at(-1)
  const isEnd = last?.at === text.length
  let free = shown.rows * 2 - 2
  const buttons = ideas.map(({ idea, whole }, i) => {
    const { letters } = layout(whole, shown.stops, cols, unfolded)
    const mine = letters.filter(({ at, width }) => at >= whole.trimEnd().length - idea.trim().length && width > 0)
    const rows = mine.map(letter => letter.row)
    const [first, end] = [Math.min(...rows), Math.max(...rows)]
    const isNewSum = idea.startsWith('\n')
    // The first is where the pen is, and the others keep clear of it and of each other.
    const top = i === 0 && !isNewSum ? first * 2 : Math.max(first * 2, free + (isNewSum && i === 0 ? 3 : 0))
    free = top + (end - first + 1) * 2 + 1
    const from = Math.min(...mine.map(letter => letter.col))
    const width = Math.max(...mine.map(letter => letter.col + letter.width)) - from
    const made = button('offer', idea.trim(), { col: from - 0.5, top: top - 0.5 }, width + 1, (end - first + 1) * 2 + 1, how => {
      chosen(made, (first * 2 - top) * square)
      write(whole, how)
    })
    const picture = draw('svg', { 'aria-hidden': 'true' }, draw('g', { transform: `scale(${square / UNIT})` }, ...mine.map(({ letter, row, col }) =>
      draw('g', { transform: `translate(${(col - from + 0.5) * UNIT} ${(row - first) * ROW + 5})` }, letterNode(letter)))))
    made.append(picture)
    return made
  })
  if (isEnd && now.fault === null && !last.isOver) {
    const width = last.isFolded ? START + 3 : widthOf(last.lines.slice(-1))
    const rule = button('offer rule', 'Start a new sum', { col: -0.5, top: shown.rows * 2 - 0.75 }, width + 0.5, 2.75, how => write(`${text}\n`, how))
    rule.append(draw('svg', { 'aria-hidden': 'true' }, draw('g', { transform: `scale(${square / UNIT})` },
      ...[5.9, 8.3].map(y => draw('path', { d: `M3 ${y}H${width * UNIT + 5}` })))))
    buttons.push(rule)
  }
  for (const total of shown.totals.filter(total => total.isFolded && !total.isStale)) {
    const more = button('offer', 'Show the rest', { col: START - 0.5, top: (total.row + total.lines.length) * 2 - 0.5 }, 4, 3, () => {
      unfolded.add(total.at)
      look('opened')
      const { row, lines } = shown.totals.find(({ at }) => at === total.at)
      show(row, lines.length * 2 + 6)
    })
    more.append(draw('svg', { 'aria-hidden': 'true' }, draw('g', { transform: `translate(${square / 2} ${square / 2}) scale(${square / UNIT})` }, ...lineNodes('...', -MARGIN, -TOP))))
    more.classList.add('more')
    buttons.push(more)
  }
  offers.style.setProperty('--delay', `${delay}ms`)
  // Nothing can be pressed before it can be seen, or a quick double tap would write twice.
  offers.replaceChildren(...buttons)
}

/** The faint writing stays a moment, while the dark goes over it. */
function chosen(made, rise) {
  if (isStill) return
  const ghost = made.cloneNode(true)
  ghost.className = 'offer ghost'
  $('ghosts').replaceChildren(ghost)
  requestAnimationFrame(() => { ghost.style.transform = `translateY(${rise}px)` })
  setTimeout(() => ghost.remove(), 420)
}

function resize() {
  const bottoms = [...offers.children].map(button => Number(button.dataset.bottom))
  const bottom = Math.max(shown.rows * 2, ...bottoms) + TOP * 2
  $('sheet').style.height = `${Math.max(bottom * square, note.offsetTop + note.offsetHeight) + 6 * square}px`
  ink.setAttribute('height', bottom * square + 2 * square)
  rubber.hidden = pen.value === ''
}

/** Changes the writing, and leaves a phone's keyboard up or down as it was. */
function write(text, how) {
  // This way the browser's own undo knows about it.
  if (document.activeElement === pen) {
    pen.select()
    if (text === '') document.execCommand('delete')
    else document.execCommand('insertText', false, text)
  }
  if (pen.value !== text) pen.value = text
  pen.setSelectionRange(text.length, text.length)
  unfolded = new Set()
  look(how)
  follow()
}

/** Keeps the end of the writing, and what could come next, in sight. */
function follow() {
  const { row } = shown.pens[pen.selectionEnd]
  show(row, pen.selectionEnd === pen.value.length ? Math.max((shown.rows - row) * 2, 4) + 8 : 4)
}

/** Brings a row into sight, and as many squares from there down as fit. The paper moves a row at a time. */
function show(row, need) {
  const view = window.visualViewport
  const top = paper.getBoundingClientRect().top + (TOP + row) * 2 * square
  const over = top + need * square - (view.offsetTop + view.height)
  const under = view.offsetTop + 2 * square - top
  const by = over > 0 ? Math.min(over, -under) : under > 0 ? -under : 0
  const rowHeight = 2 * square
  if (by !== 0) scrollBy({ top: Math.sign(by) * Math.ceil(Math.abs(by) / rowHeight) * rowHeight, behavior: isStill ? 'instant' : 'smooth' })
}

// The pen. The writing is a real text box, slid under the paper so that its own
// caret stands where the next letter will be drawn.

function movePen() {
  const at = pen.selectionDirection === 'backward' ? pen.selectionStart : pen.selectionEnd
  const before = pen.value.slice(0, at)
  const { row, col } = shown.pens[at] ?? shown.pens.at(-1)
  const line = before.length - before.lastIndexOf('\n') - 1
  const lines = pen.value.split('\n')
  pen.style.width = `${Math.max(...lines.map(line => line.length), 1) * square + 20 * square}px`
  pen.style.height = `${(lines.length + 1) * 2 * square}px`
  const x = (MARGIN + col - line) * square
  const y = (TOP + row - before.split('\n').length + 1) * 2 * square
  pen.style.transform = `translate(${x}px, ${y}px)`
  drawSelection(shown)
}

function placeAt(event) {
  const box = ink.getBoundingClientRect()
  const row = (event.clientY - box.top) / square / 2 - TOP - 0.5
  const col = (event.clientX - box.left) / square - MARGIN
  return pointedAt(shown.pens, row, col)
}

pen.addEventListener('input', () => {
  // Phones like to curl the quotes.
  const straight = pen.value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  if (straight !== pen.value) {
    const { selectionStart, selectionEnd } = pen
    pen.value = straight
    pen.setSelectionRange(selectionStart, selectionEnd)
  }
  unfolded = new Set()
  if (pen.value === shown.text) return
  look('typed')
  follow()
})

document.addEventListener('selectionchange', () => {
  if (document.activeElement !== pen || pen.value !== shown.text) return
  movePen()
})
for (const event of ['focus', 'blur']) pen.addEventListener(event, movePen)

pen.addEventListener('keydown', event => {
  const { selectionStart, selectionEnd, value } = pen
  const isAtEnd = selectionStart === value.length
  const at = pen.selectionDirection === 'backward' ? selectionStart : selectionEnd
  const go = to => {
    event.preventDefault()
    if (!event.shiftKey) return pen.setSelectionRange(to, to)
    const fixed = pen.selectionDirection === 'backward' ? selectionEnd : selectionStart
    pen.setSelectionRange(Math.min(fixed, to), Math.max(fixed, to), to < fixed ? 'backward' : 'forward')
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  const { row, col } = shown.pens[at]
  const rows = [...new Set(shown.pens.filter(pen => pen !== undefined).map(pen => pen.row))]
  // The faint writing is where the pen would go next, so going there writes it.
  if (event.key === 'ArrowRight' && isAtEnd && !event.shiftKey && !event.repeat) offers.querySelector('.offer:not(.rule)')?.click()
  if (event.key === 'ArrowDown') {
    const next = rows.find(other => other > row)
    if (next !== undefined) go(nearest(shown.pens, next, col))
    else if (isAtEnd && !event.shiftKey && !event.repeat) {
      event.preventDefault()
      offers.firstElementChild?.focus()
    } else go(value.length)
  }
  if (event.key === 'ArrowUp') go(row === rows[0] ? 0 : nearest(shown.pens, rows.findLast(other => other < row), col))
  if (event.key === 'Home') go(nearest(shown.pens, row, 0))
  if (event.key === 'End') go(shown.pens.findLastIndex(pen => pen?.row === row))
})

offers.addEventListener('keydown', event => {
  const all = [...offers.children]
  const at = all.indexOf(document.activeElement)
  if (event.key === 'ArrowDown') all[at + 1]?.focus()
  else if (event.key === 'ArrowUp') (all[at - 1] ?? pen).focus()
  else return
  event.preventDefault()
})

// Writing works wherever you are on the page.
document.addEventListener('keydown', event => {
  const isWriting = event.key.length === 1 && event.key !== ' ' || event.key === 'Backspace'
  if (!isWriting || document.activeElement === pen || event.ctrlKey || event.metaKey || event.altKey) return
  pen.setSelectionRange(pen.value.length, pen.value.length)
  pen.focus()
})

// A mouse drags over the paper, not over the text box beneath it.
let anchor
paper.addEventListener('mousedown', event => {
  if (event.button !== 0 || event.target.closest('button, a, #note')) return
  event.preventDefault()
  const to = placeAt(event)
  pen.focus({ preventScroll: true })
  if (event.detail === 1) {
    anchor = event.shiftKey ? pen.selectionStart : to
    pen.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to))
    return
  }
  const isWord = /[^\s()[\]{},;]/
  const [from, end] = event.detail === 2
    ? [pen.value.slice(0, to).match(/[^\s()[\]{},;]*$/).index, to + pen.value.slice(to).search(/[\s()[\]{},;]|$/)]
    : [0, pen.value.length]
  if (event.detail > 2 || isWord.test(pen.value.slice(from, end))) pen.setSelectionRange(from, end)
})
document.addEventListener('mousemove', event => {
  if (anchor === undefined) return
  const to = placeAt(event)
  pen.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? 'backward' : 'forward')
})
document.addEventListener('mouseup', () => { anchor = undefined })
// A finger taps.
paper.addEventListener('click', event => {
  if (event.pointerType === 'mouse' || event.target.closest('button, a, #note')) return
  const to = placeAt(event)
  pen.focus({ preventScroll: true })
  pen.setSelectionRange(to, to)
  follow()
})

// Buttons leave the pen where it is.
for (const place of [offers, rubber]) place.addEventListener('mousedown', event => event.preventDefault())

// Holding it down keeps on rubbing, as holding Backspace does. However long a
// press was, all it took comes back as one thing.
let isRubbing = false
function rub(count) {
  if (pen.value === '') return letGo()
  if (!isRubbing) rubbed.push(pen.value)
  isRubbing = true
  let text = pen.value
  for (let i = 0; i < count; i++) text = rubOut(text, now)
  write(text, 'opened')
}

let holding
const letGo = () => { clearInterval(holding); clearTimeout(holding) }
rubber.addEventListener('pointerdown', () => {
  letGo()
  isRubbing = false
  const each = Math.ceil(now.steps.length / 12)
  holding = setTimeout(() => { holding = setInterval(rub, 130, each) }, 450)
})
for (const event of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) rubber.addEventListener(event, letGo)
rubber.addEventListener('contextmenu', event => event.preventDefault())
rubber.addEventListener('click', event => {
  // Letting go after a hold is a click too, but a key's click never comes after one.
  if (event.detail === 0) isRubbing = false
  if (!isRubbing) rub(1)
  isRubbing = false
})

let wide = 0
new ResizeObserver(() => {
  if (paper.clientWidth === wide) return
  wide = paper.clientWidth
  measure()
  drawnLetters.forEach(({ node }) => node?.remove())
  drawnLetters = []
  look('opened')
}).observe(paper)
window.visualViewport.addEventListener('resize', () => { if (document.activeElement === pen) follow() })

$('name').append(...lettersOf('RARO').map(({ letter, at }) => draw('g', { transform: `translate(${at * 10.5} 0)` }, letterNode(letter))))
pen.value = book.read() || '1'
pen.setSelectionRange(pen.value.length, pen.value.length)
if (hasKeys) pen.focus({ preventScroll: true })
