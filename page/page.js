const $ = id => document.getElementById(id)
const [ink, totals, pen, remarks, next] = ['ink', 'totals', 'pen', 'remarks', 'next'].map($)
const lessons = JSON.parse($('lessons').textContent)
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const element = (name, className, text = '') => Object.assign(document.createElement(name), { className, textContent: text })

// The interpreter

const module = new WebAssembly.Module(Uint8Array.from(atob($('wasm').textContent), c => c.charCodeAt(0)))

/** A new instance each time, so nothing that goes wrong in one run can reach the next. */
function run(text) {
  const { memory, room_for, run, answer } = new WebAssembly.Instance(module, {}).exports
  const bytes = new TextEncoder().encode(text)
  const at = room_for(bytes.length)
  new Uint8Array(memory.buffer, at, bytes.length).set(bytes)
  const length = run(crypto.getRandomValues(new Uint32Array(1))[0])
  return JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, answer(), length)))
}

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
  ink.replaceChildren(...places.slice(0, -1).map((start, i) => {
    const end = places[i + 1]
    const step = steps.find(step => step.start <= start && end <= step.end)
    const piece = element('span', '', text.slice(start, end))
    piece.classList.toggle('name', /^as\b/.test(step ? text.slice(step.start) : ''))
    piece.classList.toggle('skipped', step?.kind === 'a fault' && !(fault && fault.start < step.end))
    piece.classList.toggle('fault', Boolean(fault && !fault.unfinished && fault.start <= start && end <= fault.end))
    return piece
  }), '\u200b')
}

/** Where a step's last letter is on the paper. */
function placeOf(step) {
  const range = document.createRange()
  const at = [...ink.children].find((piece, i, all) => (piece.end = (all[i - 1]?.end ?? 0) + piece.textContent.length) >= step.end)
  range.selectNodeContents(at)
  const paper = ink.getBoundingClientRect()
  const box = [...range.getClientRects()].at(-1)
  return { left: box.left - paper.left, right: box.right - paper.left, row: Math.round((box.top + box.height / 2 - paper.top) / rowHeight() - .5) }
}

const rowHeight = () => parseFloat(getComputedStyle(ink).lineHeight)

let lastShown = []

/** Under each step, what the line has come to so far. After the last one, the answer. */
function writeTotals() {
  const text = pen.value
  const height = rowHeight()
  const width = ink.clientWidth
  const shown = []
  let before = { row: -1, right: 0 }
  now.steps.forEach((step, i) => {
    if (step.kind === 'a fault' || step.kind === 'nothing') return
    const place = placeOf(step)
    const later = now.steps[i + 1]
    const isFirst = !text.slice(0, step.start).split('\n').at(-1).trim() || now.steps[i - 1]?.kind === 'nothing'
    const isLast = !later || text.slice(step.end, later.start).includes('\n')
    const isName = /^as\b/.test(text.slice(step.start))
    const from = place.row === before.row ? before.right : 0
    if (!isName && !(isFirst && isLast)) {
      const total = element('span', '', step.value)
      total.style.top = `${place.row * height + height / 2 + height / 5}px`
      totals.append(total)
      const needs = Math.ceil(total.scrollWidth)
      const room = place.right - from - 6
      const wide = Math.min(needs, isLast ? Math.max(room, width - from - 6) : room)
      const left = Math.max(from + 4, place.right - wide)
      Object.assign(total.style, { left: `${left}px`, width: `${wide}px` })
      total.remove()
      shown.push(total)
      before = { row: place.row, right: left + wide }
    }
    const waits = now.fault && !later
    if (isLast && !waits && step.kind !== 'a function') {
      const answer = element('span', 'answer', `= ${step.value}`)
      totals.append(answer)
      const needs = Math.ceil(answer.scrollWidth)
      const room = width - place.right - 8
      answer.remove()
      if (needs <= room || isFirst || isName) {
        const inline = needs <= room
        Object.assign(answer.style, {
          left: inline ? `${place.right + 10}px` : '0',
          maxWidth: '100%',
          top: `${place.row * height + (inline ? height * .29 : height * .72)}px`,
        })
        shown.push(answer)
        if (!inline) before = { row: place.row, right: width }
      }
    }
  })
  shown.forEach((total, i) => {
    const [was, is] = [lastShown[i], total]
    if (was?.textContent !== is.textContent || was?.className !== is.className) is.classList.add('new')
  })
  lastShown = shown.map(({ textContent, className }) => ({ textContent, className }))
  totals.replaceChildren(...shown)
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
    lines.push(speak('waiting', 'Printed:'), element('div', 'printed', printed.join('\n')))
    lines.at(-1).tabIndex = 0
  }
  const cramped = [...totals.children].some(total => total.scrollWidth > total.clientWidth + 1)
  if (last?.value && !fault && (cramped || (last.value.length > 24 && !totals.textContent.includes(`= ${last.value}`)))) {
    lines.push(element('div', 'whole', `= ${last.value}`))
  }
  if (fault) {
    const kind = fault.unfinished ? 'waiting' : 'fault'
    lines.push(speak(kind, fault.message), speak('help', fault.help))
  }
  const school = !fault && schoolSays()
  if (school) {
    const line = speak('teacher', '')
    line.append(element('span', 'ticks', '✅✅✅ '), `${school.name} would say `, element('s', '', String(school.answer)), ', and go back to do it.')
    lines.push(line)
  }
  remarks.replaceChildren(...lines)
}

// What could come next

const BY_KIND = {
  'a number': ['+ 2', '* 3', 'sqrt', 'as NEW', '> 5', '{ - 1 }'],
  'some text': ["+ '!'", 'as NEW', 'print'],
  'a set': ['map { * 2 }', 'map sqrt', 'as NEW', 'each print'],
  'a map': ['as NEW', 'map { .v * 2 }'],
  'true or false': ["if { 'yes' } else { 'no' }", 'as NEW'],
  'a function': ['as NEW'],
  'an Error': ['as NEW', ';'],
}
const TO_START = ['1', '9 sqrt', '[ 1, 2, 3 ]', '{ a: 1, b: 2 }', "'hello'"]
const NEW_NAMES = ['this', 'that', 'lucky', 'biscuit', 'kiwi', 'jandals']

function offerNext() {
  const text = pen.value
  const { steps, names, fault } = now
  const last = steps.at(-1)
  const functions = names.filter(name => name.applies).map(({ name }) => name)
  const values = names.filter(name => !name.applies).map(({ name }) => name)
  const fresh = !last || last.kind === 'nothing' || /\n\s*$/.test(text)
  let ideas
  if (fault?.unfinished) {
    const closes = fault.message.match(/ends with `(.)`/)
    const after = fault.message.match(/^`(\w+)/)?.[1]
    ideas = closes ? [closes[1]]
      : after === 'as' || after === 'fn' ? NEW_NAMES.slice(0, 3)
      : ['map', 'each', 'if', 'else'].includes(after) ? ['{ + 2 }', ...functions]
      : ['2', '10', ...values]
  } else if (fault) {
    ideas = last?.kind === 'a fault' ? ['try'] : []
  } else if (fresh) {
    ideas = [...values.slice(-3), ...TO_START]
  } else {
    const key = last.kind === 'a map' && last.value.match(/^\{ ([\p{L}_][\p{L}\d_-]*):/u)
    ideas = [...(key ? [`.${key[1]}`] : []), ...(last.kind === 'a number' ? functions.slice(-3) : []), ...BY_KIND[last.kind]]
  }
  const newName = NEW_NAMES.find(name => !names.some(taken => taken.name === name)) ?? 'another'
  next.replaceChildren(...ideas.slice(0, 7).map(idea => {
    const button = element('button', '', idea.replace('NEW', newName))
    button.type = 'button'
    return button
  }))
  $('prompt').textContent = fault && !fault.unfinished ? (ideas.length ? 'Catch it, or rub it out:' : 'Rub it out, or fix it:') : fresh ? 'Start with one:' : 'Keep going. Add one:'
  for (const id of ['rub', 'blank', 'line']) $(id).disabled = !text.trim()
}

/** Changes the end of the writing, and leaves the keyboard as it was. */
function rewrite(text) {
  stopWriting()
  pen.value = text
  pen.setSelectionRange(text.length, text.length)
  look()
}

const append = more => rewrite(pen.value + (!pen.value || /\s$/.test(pen.value) ? '' : ' ') + more)

next.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (button) append(button.textContent)
})
$('line').addEventListener('click', () => rewrite(`${pen.value.trimEnd()}\n`))
$('blank').addEventListener('click', () => rewrite(''))
$('rub').addEventListener('click', () => {
  const text = pen.value.trimEnd()
  const last = now.steps.filter(step => step.start < text.length).at(-1)
  const unread = last && text.slice(last.end).trim()
  rewrite(text.slice(0, unread ? last.end : last?.start ?? 0).trimEnd())
})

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
pen.addEventListener('pointerdown', () => finishWriting())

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
  const { title, note, code } = lessons[page]
  $('title').textContent = title
  $('note').innerHTML = note
  $('turn').textContent = page + 1 < lessons.length ? 'next page →' : 'back to page 1'
  for (const [i, button] of [...document.querySelectorAll('#contents button')].entries()) {
    button.toggleAttribute('aria-current', i === page)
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

$('contents').append(...lessons.map(({ title }, i) => {
  const item = element('li')
  const button = element('button', '', title)
  button.type = 'button'
  button.addEventListener('click', () => {
    open(i)
    document.querySelector('.book').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' })
  })
  item.append(button)
  return item
}))
$('turn').addEventListener('click', () => open((page + 1) % lessons.length))

addEventListener('resize', () => writeTotals())
document.fonts.ready.then(() => open(0))
