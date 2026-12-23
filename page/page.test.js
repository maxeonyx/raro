import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { strokesOf } from './hand.js'
import { interpreter } from './interpreter.js'
import { carry, layout, onePerPlace, pointedAt, stops, withStale } from './layout.js'
import { add, offer, rubOut, takenOff, wordsIn } from './offers.js'

const wasm = interpreter(readFileSync(new URL('../target/wasm32-unknown-unknown/release/raro.wasm', import.meta.url)))
const run = text => {
  const result = wasm(text)
  return { ...result, steps: onePerPlace(result.steps) }
}
const layOut = (text, cols) => layout(text, stops(text, run(text).steps), cols)

/** The paper as plain text: `>` for what was printed, `_` for a sum that's ruled off, `✓` for a tick. */
function paper(text, cols = 22) {
  const { letters, totals, rows } = layOut(text, cols)
  const grid = Array.from({ length: rows }, () => [])
  const put = (row, col, line) => [...line].forEach((letter, i) => { grid[row][col + i] = letter })
  for (const { letter, row, col, width } of letters) if (width > 0) put(row, col, letter)
  for (const { row, lines, kind, isMarked, isOver, isFolded } of totals) {
    put(row, 0, kind === 'total' ? '=' : '>')
    lines.forEach((line, i) => put(row + i, 2, line))
    if (isFolded) put(row + lines.length, 2, '…')
    if (isMarked) put(row, cols, '✓')
    if (isOver) put(row, cols, '_')
  }
  return grid.map(row => Array.from(row, letter => letter ?? ' ').join('').trimEnd()).join('\n')
}

test('each total starts a row, and what you do to it next comes after it', () => {
  const pages = [
    ['1', '  1'],
    ['1 + 2 * 3 sqrt as x * x', `
  1 + 2
= 3 * 3
= 9 sqrt              ✓
= 3 as x * x
= 9`],
    ['1 + 2 *', `
  1 + 2
= 3 *`],
    ['1+2*3', `
  1+2
= 3 *3
= 9                   ✓`],
    // A new line you write is a new row. A new sum rules off the last one.
    ['1 + 2\n* 3\n4 + 4; 2 + 2', `
  1 + 2
= 3
  * 3
= 9                   _
  4 + 4;
= 8                   _
  2 + 2
= 4`],
    // The inside of a function is as you wrote it, and says nothing.
    ['fn half {\n  / 2\n}\n10 half', `
  fn half {
    / 2
  }
  10 half
= 5`],
    ['[ 1, 2, 3 ] map { * 0 }', `
  [ 1, 2, 3 ]
    map { * 0 }
= [ 0, 0, 0 ]`],
    ["5 > 3 if { 'yes' } else { 'no' }", `
  5 > 3
= true if { 'yes' }
    else { 'no' }
= "yes"`],
    ['{ b: 1 } as box\nbox.b + 1', `
  { b: 1 } as box
  box.b
= 1 + 1
= 2`],
    ["'hi' print + '!'", `
  'hi' print
> hi
  + '!'
= "hi!"`],
    ['1 / 0 try', `
  1 / 0 try
= Error( Nothing
  divides by 0. )`],
    ['40 range', `
  40 range
= [ 1, 2, 3, 4, 5, 6,
  7, 8, 9, 10, 11, 12,
  13, 14, 15, 16, 17,
  …`],
  ]
  for (const [text, drawn] of pages) assert.equal(paper(text), drawn.replace(/^\n/, ''), text)
})

test('a letter never moves because of what is written after it', () => {
  const programs = [
    '1 + 2 * 3 sqrt as x * x; x - 1.5',
    "5 > 3 if { 'yes' } else { 'no' } + '!'",
    "5 > 3 if { 'yes' } + 'e'",
    '[ 1, 2, 3 ] map { + 2 } == [ 3, 4, 5 ] as same-again',
    'fn fib { as n\n  n <= 1 if { n } else {\n  n - 1 fib + (n - 2 fib)\n} }\n10 fib as answer\nanswer + 1',
    "{ what: 'chips', who: 'Dave' } fn\"{who} ate {what}\" print",
  ]
  for (const text of programs) {
    let before = []
    for (let end = 1; end <= text.length; end++) {
      const now = layOut(text.slice(0, end), 60).letters.filter(({ letter }) => letter.trim() !== '')
      for (const [i, { letter, row, col }] of before.entries()) {
        assert.deepEqual([now[i].row, now[i].col], [row, col], `${letter} in ${text.slice(0, end)}`)
      }
      before = now
    }
  }
})

test('mending the middle leaves the rest where it was', () => {
  const [text, broken] = ['1 + 2 * 3 sqrt', '1 +  * 3 sqrt']
  const old = { text, stops: stops(text, run(text).steps) }
  const { steps } = run(broken)
  const mending = layout(broken, withStale(steps, stops(broken, steps), carry(broken, old)), 22)
  const rowOf = (letters, letter) => letters.find(found => found.letter === letter).row
  for (const letter of '*3s') assert.equal(rowOf(mending.letters, letter), rowOf(layOut(text, 22).letters, letter), letter)
})

/** Takes one offer after another, and says what was there each time. */
function walk(choose, taps) {
  const seen = new Set()
  let text = '1'
  for (let tap = 0; tap < taps; tap++) {
    wordsIn(text).forEach(word => seen.add(word))
    const now = run(text)
    const offers = offer(text, now, run, { seen })
    assert.ok(offers.length > 0, `nothing to write after\n${text}`)
    for (const idea of offers) {
      const { fault } = run(add(text, idea, now))
      assert.ok(idea === '/ 0' || fault === null || fault.unfinished, `${text} ${idea}: ${fault?.message}`)
    }
    text = add(text, choose(offers, text), now)
  }
  return { text, seen }
}

test('whatever you tap, there is more to write and it works', () => {
  let dice = 1
  const roll = sides => (dice = (dice * 48271) % 2147483647) % sides
  for (let i = 0; i < 15; i++) walk(offers => offers[roll(offers.length)], 40)
})

test('taking whatever is new meets every word there is', () => {
  const { seen } = walk((offers, text) => offers.findLast(idea => !text.includes(idea)) ?? offers[0], 60)
  const all = 'as range second bracket list compare try fn text box each gossip fib'.split(' ')
  assert.deepEqual(all.filter(word => !seen.has(word)), [])
})

test('the offers follow what was just written', () => {
  const offered = text => offer(text, run(text), run)
  const times = [
    ['1', '+ 2'],
    ['1 + 2 * 3', 'sqrt'],
    ['3 as x', '* x'],
    ['3 as x + 4 as y', '* x'],
    ['3 range map range', 'each print'],
    ['1 / 0', 'try'],
    ['fn foo', '{ + 2 }'],
    ['fn foo { + 2 }', '\n10 foo'],
    ['{ b: 1 }.', 'b'],
    ["'a' +", "'!'"],
    ['(1 + 2', ')'],
    ['5 > 3', "if { 'yes' } else { 'no' }"],
  ]
  for (const [text, first] of times) assert.equal(offered(text)[0], first, text)
})

test('odd writing never gets an offer that goes wrong', () => {
  const written = [
    '', '-4', '1e308', '5 as sqrt', 'x = 5', 'foo +', 'foo\n5 + 2', '(', 'f"{', '5 as {', '5 as { a', '5 > 3 if', "5 > 3 if { 'a' } else",
    '{ a: 1 } map', '[ 1 ] each', '{ 1: 5 }.', 'fn', "'a' <", "[ 'a' ]", "{ a: 'x' }", '{ a: sqrt }', '{ + "a" } as foo\n5',
    'fn f { f }; 1 f', '5 # five', '{ a: 1 }.b', '[ ]', '{,}', 'sqrt', '1 + 2;', '1 + 2\n\n',
  ]
  for (const text of written) {
    const now = run(text)
    for (const idea of offer(text, now, run)) {
      const { fault } = run(add(text, idea, now))
      assert.ok(idea === '/ 0' || fault === null || fault.unfinished, `${text} ${idea}: ${fault?.message}`)
    }
  }
})

test('writing after a comment is not part of the comment', () => {
  const press = (text, more) => add(text, more, run(text))
  assert.equal(press('5 # five', '+ 2'), '5 # five\n+ 2')
  assert.equal(press("5 as n; '# not one'", 'print'), "5 as n; '# not one' print")
  assert.equal(press("'# still text", "'"), "'# still text '")
})

test('the rubber takes one thing at a time', () => {
  const times = [
    ['1 + 2 * 3', '1 + 2'],
    ['1 + 2 +', '1 + 2'],
    ['1 + 2)', '1 + 2'],
    ['1 + 2\n', '1 + 2'],
    ['1 + 2\n5', '1 + 2\n'],
    ['x = 5', 'x ='],
    ['fn foo {\n  as n\n  n * 2', 'fn foo {\n  as n\n  n *'],
    ['fn foo { + 2 }', ''],
    ['# one two', '# one'],
    ['1', ''],
  ]
  for (const [text, left] of times) assert.equal(rubOut(text, run(text)), left, text)
})

test('whatever the rubber took is offered back, however much it was', () => {
  for (const text of ['1 + 2 * 3 sqrt', '1 + 2\n* 3  \n\n4 + 4', 'fn half {\n  / 2\n}\n10 half', '5 # five six']) {
    const now = run(text)
    for (let left = text; left !== '';) {
      left = rubOut(left, now)
      assert.ok(text.startsWith(left), left)
      const rubbed = takenOff(text, left)
      assert.ok(rubbed.trim() === '' || offer(left, run(left), run, { rubbed }).includes(rubbed), `${rubbed} after ${left}`)
    }
  }
})

test('the pen goes where you point, and below the writing is the end of it', () => {
  const { pens } = layOut('1 + 2 * 3', 22)
  const times = [[0, 3, 1], [0, 20, 5], [1, 4, 6], [2, 2, 9], [9, 0, 9]]
  for (const [row, col, at] of times) assert.equal(pointedAt(pens, row, col), at, `${row} ${col}`)
})

test('the hand can write every letter on a keyboard', () => {
  const keys = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i))
  assert.deepEqual(keys.filter(key => strokesOf(key).length === 0), [])
})
