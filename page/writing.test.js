import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { interpreter } from './interpreter.js'
import { add, offer, rubOut } from './writing.js'

const run = interpreter(readFileSync(new URL('../target/wasm32-unknown-unknown/release/raro.wasm', import.meta.url)))
const press = (text, more) => add(text, more, run(text))
const offered = text => offer(text, run(text), run)

test('nothing offered goes wrong', () => {
  const written = [
    '', '1 + 2 * 3', '-4', '1e308', '5 as sqrt', 'x = 5', 'foo +', 'foo\n5 + 2', '(', 'f"{', '5 as {', '5 as { a',
    '5 > 3 if', "5 > 3 if { 'a' } else", '{ a: 1 } map', '[ 1 ] each', '{ a: 1 }.', '{ 1: 5 }.', 'fn', 'fn foo', "'a' +", "'a' <",
    "[ 'a' ]", "{ a: 'x' }", '{ a: sqrt }', '{ + "a" } as foo\n5', 'fn f { f }; 1 f', 'fn f { + 1 f + 1 }; 1 f', '5 # five', '{ a: 1 }.b',
  ]
  for (const text of written) {
    for (const idea of offered(text)) {
      const { fault } = run(press(text, idea))
      assert.ok(!fault || fault.unfinished, `${text} ${idea}: ${fault?.message}`)
    }
  }
})

test('something is still offered where it can help', () => {
  assert.deepEqual(offered('{ a: 1 }.b'), ['try'])
  assert.deepEqual(offered('{ a: 1 }.'), ['a'])
  assert.deepEqual(offered('fn foo'), ['{ + 2 }'])
  assert.deepEqual(offered("'a' +"), ["'!'"])
  assert.deepEqual(offered('{ a: 1 } map'), ['{ .v + 2 }'])
  assert.deepEqual(offered('5 > 3 if'), ["{ 'yes' }"])
})

test('adding after a comment is not part of the comment', () => {
  assert.equal(press('5 # five', '+ 2'), '5 # five\n+ 2')
  assert.equal(press("5 as n; '# not one'", 'print'), "5 as n; '# not one' print")
  assert.equal(press("'# still text", "'"), "'# still text '")
})

test('rubbing out takes one thing at a time', () => {
  const times = [
    ['1 + 2 * 3', '1 + 2'],
    ['1 + 2 +', '1 + 2'],
    ['1 + 2)', '1 + 2'],
    ['1 + 2\n', '1'],
    ['foo\n5 + 2', 'foo\n5'],
    ['x = 5', 'x ='],
    ['fn foo {\n  as n\n  n * 2', 'fn foo {\n  as n\n  n *'],
    ['fn foo { + 2 }', ''],
    ['# one two', '# one'],
  ]
  for (const [text, left] of times) assert.equal(rubOut(text, run(text)), left)
})
