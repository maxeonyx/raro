import { interpreter } from './interpreter.js'
import { add, offer, rubOut } from './writing.js'

const $ = id => document.getElementById(id)
const [ink, totals, pen, remarks, next] = ['ink', 'totals', 'pen', 'remarks', 'next'].map($)
const lessons = JSON.parse($('lessons').textContent)
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const element = (name, className, text = '') => Object.assign(document.createElement(name), { className, textContent: text })

// The interpreter

const run = interpreter(Uint8Array.from(atob($('wasm').textContent), c => c.charCodeAt(0)))

function runSafely(text) {
  try {
    return run(text)
  } catch (error) {
    // The browser gives a page only so much stack or memory, and some give less than others.
    const message = 'This went too deep, or got too big, for your browser.'
    const fault = { start: 0, end: 0, unfinished: false, message, help: 'Give it a way to stop, or try something smaller.' }
    console.warn(error)
    return { steps: [], printed: [], names: [], fault }
  }
}

// The page

let now = { steps: [], printed: [], names: [], fault: null }

function look() {
  now = runSafely(pen.value)
  // `fn foo { … }` is two steps in one place. The last one speaks for both.
  now.steps = now.steps.filter((step, i) => step.end !== now.steps[i + 1]?.end)
  writeInk()
  writeTotals()
  writeRemarks()
  offerNext()
}

/** The same letters as the pen's, in the same places, but with a colour for each part. */
function writeInk() {
  const text = pen.value
  const { steps, fault } = now
  const cuts = new Set([0, text.length, ...steps.flatMap(step => [step.start, step.end])])
  if (fault) cuts.add(fault.start).add(fault.end)
  const places = [...cuts].sort((a, b) => a - b)
  let at = 0
  ink.replaceChildren(...places.slice(0, -1).map((start, i) => {
    const end = places[i + 1]
    while (steps[at]?.end <= start) at++
    const step = steps[at]?.start <= start ? steps[at] : undefined
    const piece = element('span', '', text.slice(start, end))
    piece.classList.toggle('name', Boolean(step) && /^as\b/.test(text.slice(step.start, step.start + 3)))
    piece.classList.toggle('skipped', step?.kind === 'a fault' && steps[at - 1]?.kind === 'a fault')
    piece.classList.toggle('fault', Boolean(fault && !fault.unfinished && fault.start <= start && end <= fault.end))
    return piece
  }), '\u200b')
}

const rowHeight = () => parseFloat(getComputedStyle(ink).lineHeight)

/** Where each step's last letter is on the paper. */
function placesOf(steps) {
  const paper = ink.getBoundingClientRect()
  const height = rowHeight()
  const range = document.createRange()
  const pieceEndingAt = new Map()
  let end = 0
  for (const piece of ink.children) pieceEndingAt.set(end += piece.textContent.length, piece)
  return steps.map(step => {
    range.selectNodeContents(pieceEndingAt.get(step.end))
    const box = [...range.getClientRects()].at(-1)
    return { right: box.right - paper.left, row: Math.round((box.top + box.height / 2 - paper.top) / height - .5) }
  })
}

let lastShown = []

/** On the line below the writing: a small total under each step, and the answer at the far right. */
function writeTotals() {
  const text = pen.value
  const { fault } = now
  // A name still being typed is nobody's name yet, and no reason to take the answer away.
  const isNaming = Boolean(fault) && fault.end === text.length && fault.message.startsWith('Nothing is called')
  const steps = isNaming ? now.steps.slice(0, -1) : now.steps
  const height = rowHeight()
  const width = ink.clientWidth
  const places = placesOf(steps)
  const shown = steps.flatMap((step, i) => {
    if (step.kind === 'a fault' || step.kind === 'nothing') return []
    const later = steps[i + 1]
    const isAnswer = later ? text.slice(step.end, later.start).includes('\n') : !fault || fault.unfinished || isNaming
    if (isAnswer ? step.kind === 'a function' : /^as\b/.test(text.slice(step.start, step.start + 3))) return []
    const total = element('span', isAnswer ? 'answer' : 'total', isAnswer ? `= ${step.value}` : step.value)
    total.classList.toggle('error', step.kind === 'an Error')
    return [{ total, isAnswer, ...places[i] }]
  })
  // Each layout is slow, so write everything, then measure everything.
  totals.replaceChildren(...shown.map(({ total }) => total))
  const widths = shown.map(({ total }) => total.scrollWidth + 2)
  const answerAt = new Map(shown.flatMap(({ isAnswer, row }, i) => (isAnswer ? [[row, width - widths[i]]] : [])))

  let filled = { row: -1, to: 0 }
  shown.forEach(({ total, isAnswer, right, row }, i) => {
    if (isAnswer) {
      total.style.top = `${(row + .75) * height}px`
      total.dataset.short = widths[i] > width + 2 ? 'yes' : ''
    } else {
      const from = filled.row === row ? filled.to + 6 : -3
      const wide = Math.min(widths[i], right + 2 - from)
      const left = right + 2 - wide
      Object.assign(total.style, { left: `${left}px`, width: `${wide}px`, top: `${(row + .66) * height}px` })
      const isCrumb = wide < widths[i] && wide < 3 * height / 4
      total.hidden = isCrumb || right + 14 > (answerAt.get(row) ?? Infinity)
      filled = { row, to: right + 2 }
    }
    const look = total.className + total.textContent
    total.classList.toggle('new', look !== lastShown[i])
    lastShown[i] = look
  })
  lastShown.length = shown.length
}

const TEACHERS = ['B.O.D.M.A.S.', 'P.E.M.D.A.S.', 'B.I.D.M.A.S.', 'D.A.D.B.O.D.', 'B.E.D.M.A.S.', 'B.A.D.A.S.S.']

/** What school would say to the last line, when it's plain sums and school says something else. */
function schoolSays() {
  const sum = pen.value.trimEnd().split('\n').at(-1)
  if (!/^\d+(\.\d+)?( [-+*/%] \d+(\.\d+)?)+$/.test(sum)) return
  const [first, ...rest] = sum.split(' ')
  const terms = [Number(first)]
  for (let i = 0; i < rest.length; i += 2) {
    const [sign, number] = [rest[i], Number(rest[i + 1])]
    if (sign === '+') terms.push(number)
    else if (sign === '-') terms.push(-number)
    else if (sign === '*') terms.push(terms.pop() * number)
    else if (sign === '/') terms.push(terms.pop() / number)
    else terms.push(terms.pop() % number)
  }
  const answer = terms.reduce((a, b) => a + b)
  if (answer !== Number(now.steps.at(-1)?.value)) return { answer, name: TEACHERS[(rest.length / 2) % TEACHERS.length] }
}

/** Text with `code` in it. */
function speak(className, text) {
  const line = element('p', className)
  line.append(...text.split('`').map((part, i) => (i % 2 ? element('code', '', part) : part)))
  return line
}

function writeRemarks() {
  const { steps, printed, fault } = now
  const last = steps.at(-1)
  const lines = []
  if (printed.length) {
    lines.push(element('div', 'printed', printed.join('\n')))
    lines.at(-1).tabIndex = 0
  }
  const isShort = [...totals.children].at(-1)?.dataset.short
  if (last?.value && !fault && !isShort) lines.push(element('p', 'spoken', `= ${last.value}`))
  if (last?.value && !fault && isShort) lines.push(element('div', last.kind === 'an Error' ? 'whole error' : 'whole', `= ${last.value}`))
  if (fault) {
    if (fault.unfinished) lines.push(speak('waiting', fault.message))
    else lines.push(speak('fault', fault.message), speak('help', fault.help))
  }
  const school = !fault && schoolSays()
  if (school) {
    const line = speak('teacher', '')
    line.append(element('span', 'ticks', '✅✅✅ '), `${school.name} says `, element('s', '', String(school.answer)))
    lines.push(line)
  }
  remarks.replaceChildren(...lines)
}

// What could come next

function offerNext() {
  const ideas = offer(pen.value, now, runSafely)
  const pressed = document.activeElement
  const isGoing = next.contains(pressed)
  next.replaceChildren(...ideas.map(idea => {
    const button = element('button', '', idea)
    button.type = 'button'
    return button
  }))
  for (const id of ['rub', 'blank', 'line']) $(id).disabled = !pen.value.trim()
  // Keyboards stay where they were, or as near as there is.
  if (isGoing || pressed.disabled) (next.firstElementChild ?? $('rub')).focus({ preventScroll: true })
}

/** Changes the end of the writing, and leaves the keyboard as it was. */
function rewrite(text) {
  stopWriting()
  pen.value = text
  pen.setSelectionRange(text.length, text.length)
  look()
}

next.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (button) rewrite(add(pen.value, button.textContent, now))
})
$('line').addEventListener('click', () => rewrite(`${pen.value.trimEnd()}\n`))
$('blank').addEventListener('click', () => rewrite(''))
$('rub').addEventListener('click', () => rewrite(rubOut(pen.value, now)))

// The writing itself

pen.addEventListener('input', () => {
  stopWriting()
  // Phones like to curl the quotes.
  const straight = pen.value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  if (straight !== pen.value) {
    const { selectionStart, selectionEnd } = pen
    pen.value = straight
    pen.setSelectionRange(selectionStart, selectionEnd)
  }
  look()
})
pen.addEventListener('pointerdown', () => {
  finishWriting()
  // Picking up the pen starts from the end, wherever you tapped. After that it goes where you put it.
  if (document.activeElement !== pen) {
    pen.addEventListener('click', () => pen.setSelectionRange(pen.value.length, pen.value.length), { once: true })
  }
})

let writing = null
let page = 0

function stopWriting() {
  clearTimeout(writing?.timer)
  writing = null
}

function finishWriting() {
  if (writing) rewrite(writing.code)
}

/** Writes a page's lines out a step at a time, so you see each total arrive. */
function open(number) {
  stopWriting()
  page = number
  const { title, code } = lessons[page]
  $('title').innerHTML = title
  for (const [i, button] of [...document.querySelectorAll('#pages button')].entries()) {
    button.ariaCurrent = i === page ? 'page' : null
  }
  if (still) return rewrite(code)
  const stops = [...new Set(runSafely(code).steps.map(step => step.end))]
  writing = { code, timer: 0 }
  pen.value = ''
  look()
  const step = () => {
    pen.value = code.slice(0, stops.shift())
    look()
    if (stops.length) writing.timer = setTimeout(step, 750)
    else stopWriting()
  }
  writing.timer = setTimeout(step, 350)
}

$('pages').prepend(...lessons.map(({ title }, i) => {
  const button = element('button', '', i + 1)
  button.type = 'button'
  button.ariaLabel = `${i + 1}: ${title.replace(/<[^>]+>/g, '')}`
  button.addEventListener('click', () => open(i))
  return button
}))
$('turn').addEventListener('click', () => open((page + 1) % lessons.length))

addEventListener('resize', () => {
  writeTotals()
  writeRemarks()
})
document.fonts.ready.then(() => open(0))
