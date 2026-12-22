// What the buttons do to the writing. Nothing here touches the page.

/** Adds one more thing. After a comment it needs a line of its own. */
export function add(text, more, { steps, fault }) {
  const unread = text.slice(steps.at(-1)?.end ?? 0)
  const inText = fault?.message.startsWith('This text is still open')
  const gap = !text || /\s$/.test(text) ? '' : !inText && /#.*$/.test(unread) ? '\n' : ' '
  return text + gap + more
}

/** Takes the last thing off: a whole step, or a word of one that isn't finished. */
export function rubOut(text, { steps }) {
  const written = text.trimEnd()
  const last = steps.filter(step => step.start < written.length).at(-1)
  const unread = written.slice(last?.end ?? 0)
  const kept = unread.trim() ? text.slice(0, last?.end ?? 0) + unread.replace(/\S+$/, '') : text.slice(0, last?.start ?? 0)
  return kept.trimEnd()
}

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
/** After this many milliseconds, the rest are offered untried. */
const LONG_ENOUGH = 100

function ideas(text, { steps, names, fault }) {
  const last = steps.at(-1)
  const functions = names.filter(name => name.applies).map(({ name }) => name)
  const values = names.filter(name => !name.applies).map(({ name }) => name)
  const key = last?.kind === 'a map' && last.value.match(/^\{ ([\p{L}_][\p{L}\d_-]*|\d+):/u)?.[1]
  if (fault?.unfinished) {
    const closes = fault.message.match(/ends with `(.)`/)?.[1]
    const after = fault.message.match(/^`(\w+|\.)/)?.[1]
    const things = [...(last?.kind === 'some text' ? ["'!'"] : []), '2', '10', ...values]
    if (closes) return [closes]
    if (fault.message.endsWith('needs a body.')) return ['{ + 2 }']
    if (after === '.') return key ? [key] : []
    if (after === 'as' || after === 'fn') return NEW_NAMES.slice(0, 3)
    if (after === 'if') return ["{ 'yes' }", ...functions]
    if (after === 'else') return ["{ 'no' }", ...functions]
    if (after === 'map' || after === 'each') return ['{ + 2 }', '{ .v + 2 }', ...functions]
    return things
  }
  if (fault) return ['try']
  if (!last || last.kind === 'nothing' || /\n\s*$/.test(text)) return [...values.slice(-3), ...TO_START]
  return [...(key ? [`.${key}`] : []), ...(last.kind === 'a number' ? functions.slice(-3) : []), ...BY_KIND[last.kind]]
}

/** Things to add next. Each is tried first, so that none of them goes wrong. */
export function offer(text, now, run) {
  const newName = NEW_NAMES.find(name => !now.names.some(taken => taken.name === name)) ?? 'another'
  const started = performance.now()
  const works = idea => {
    if (performance.now() - started > LONG_ENOUGH) return true
    const { fault } = run(add(text, idea, now))
    return !fault || fault.unfinished
  }
  return ideas(text, now).map(idea => idea.replace('NEW', newName)).filter(works).slice(0, 7)
}
