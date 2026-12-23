// What you could write next, and what the rubber takes off. Nothing here touches the page.

/** Adds one more thing. After a comment it needs a line of its own. */
export function add(text, more, { steps, fault }) {
  const unread = text.slice(steps.at(-1)?.end ?? 0)
  const isInText = Boolean(fault?.message.startsWith('This text is still open'))
  const isInComment = !isInText && /#.*$/.test(unread)
  const gap = text === '' || /\s$/.test(text) || /^\n/.test(more) ? '' : isInComment ? '\n' : ' '
  return text + gap + more
}

/** Takes the last thing off: a new line, a whole step, or a word of one that isn't finished. */
export function rubOut(text, { steps }) {
  if (/\n\s*$/.test(text) && text.trim() !== '') return text.trimEnd()
  const written = text.trimEnd()
  const last = steps.filter(step => step.start < written.length).at(-1)
  const unread = written.slice(last?.end ?? 0)
  const kept = unread.trim() === '' ? text.slice(0, last?.start ?? 0) : text.slice(0, last?.end ?? 0) + unread.replace(/\S+$/, '')
  return /\n\s*$/.test(kept) ? kept.replace(/\n\s*$/, '\n') : kept.trimEnd()
}

/** What a press of the rubber took off, as you'd write it again. */
export function takenOff(before, after) {
  const gone = before.slice(after.length).trimEnd()
  return after === '' || /\n$/.test(after) ? gone : gone.replace(/^[^\S\n]+/, '')
}

/** Everything there is to meet, in order, and how to tell that somebody has. */
const WORDS = {
  as: /\bas\b/,
  range: /\brange\b/,
  second: /\bas y\b/,
  bracket: /\{ [-+*/]/,
  set: /\[/,
  each: /\beach\b/,
  compare: /[<>]|==/,
  try: /\btry\b/,
  fn: /\bfn \w|\} as\b/,
  text: /\bf"/,
  box: /\bas \{/,
  gossip: /\bfn"/,
  fib: /\bfib\b/,
}
export const wordsIn = text => Object.keys(WORDS).filter(word => WORDS[word].test(text))

const FIB = `fn fib { as n
  n <= 1 if { n } else {
  n - 1 fib + (n - 2 fib)
} }`
const NEW_NAMES = {
  'a number': ['x', 'y', 'z'],
  'some text': ['word', 'reply'],
  'a set': ['them', 'those'],
  'a map': ['it', 'that'],
  'true or false': ['ok', 'sure'],
  'a function': ['trick', 'knack'],
  'an Error': ['oops', 'whoops'],
}
const SUMS = ['+ 2', '* 3', '- 1', '* 2', '+ 5', '/ 2', '% 7', '- 4', '* 10', '+ 1']

const isSquare = number => number > 1 && Number.isInteger(Math.sqrt(number))

/**
 * Three lists, one for each place on the paper, best first: an answer to what
 * just happened, something plain, and a word nobody has used here yet.
 */
function places(text, { steps, names, fault }, seen) {
  const last = steps.at(-1)
  const isBlank = /\n\s*$/.test(text) || last === undefined || last.kind === 'nothing'
  const kind = isBlank ? 'nothing' : last.kind
  const written = last === undefined ? '' : text.slice(last.start, last.end)
  const sum = text.slice(steps.findLast(step => step.fresh)?.start ?? 0)
  const fresh = ideas => ideas.filter(idea => !sum.includes(idea))
  /** The same start twice is enough, for somebody who won't take what it's there for. */
  const notTwice = ideas => ideas.filter(idea => text.split(idea).length < 3)
  const named = kind => names.filter(name => name.kind === kind).map(({ name }) => name)
  const functions = named('a function').reverse()
  const numbers = named('a number')
  /** What the last step named, if that's what it did. */
  const naming = written.match(/^as ([^{\s]+)$/)?.[1]
  const others = numbers.filter(name => name !== naming)
  const newName = NEW_NAMES[kind]?.find(name => !names.some(taken => taken.name === name))
  const asName = naming === undefined && newName !== undefined ? [`as ${newName}`] : []
  const list = kind === 'a map' && /^\{ \d/.test(last.value)

  if (fault?.unfinished) return [finish(last, fault, { functions, numbers })]
  if (fault) return [['try']]
  if (text === '') return [['1'], ['[ 1, 2, 3 ]'], ["'hello'"]]
  if (kind === 'a number' && last.fresh && steps.length === 1) return [['+ 2']]

  const number = kind === 'a number' ? Number(last.value) : NaN
  const starts = {
    set: ['[ 1, 2, 3 ]'],
    fn: ['fn double { * 2 }'],
    text: numbers.slice(0, 1).map(name => `f"{${name}} blind mice"`),
    box: [numbers.length > 1 ? `{ ${numbers.slice(0, 2).join(', ')} }` : '{ h: 3, w: 4 }'],
    gossip: ["{ what: 'my chips', who: 'Dave' }"],
    fib: seen.has('fn') ? [FIB] : [],
  }
  const goesOn = {
    as: asName,
    second: numbers.length === 1 && Number.isFinite(number) ? asName : [],
    range: Number.isInteger(number) && number > 1 && number < 6 ? ['range'] : [],
    bracket: Number.isFinite(number) ? ['{ * 2 }'] : [],
    compare: Number.isFinite(number) ? [others.length > 0 ? `> ${others[0]}` : '> 5'] : [],
    try: Number.isFinite(number) ? ['/ 0'] : [],
    each: kind === 'a set' ? ['each print'] : list ? ['each { .v print }'] : [],
  }
  // A sum just begun to meet a word meets it before another one is begun.
  const isMeeting = Boolean(last?.fresh) && Object.entries(starts).some(([word, [start]]) => !seen.has(word) && start !== undefined && sum.startsWith(start))
  const anew = '\n10'
  const unmet = Object.keys(WORDS)
    .filter(word => !seen.has(word) && !(isMeeting && word in starts))
    .flatMap(word => [...(isBlank ? [] : goesOn[word] ?? []), ...notTwice(starts[word] ?? []).map(start => (isBlank ? start : `\n${start}`))])

  if (kind === 'nothing') {
    const values = names.filter(name => name.kind !== 'a function').map(({ name }) => name)
    return [[...unmet, '[ 1, 2, 3 ]'], [...values.slice(-1), '10'], [...unmet.slice(1), '{ h: 3, w: 4 }']]
  }

  if (kind === 'a number') {
    const sums = fresh(SUMS).concat('+ 1', '* 2').filter(idea => idea[0] !== written[0])
    const unused = functions.filter(name => text.split(name).length === 2)
    const other = others.at(-1) ?? naming
    // Somebody who only takes the first is shown something new before long.
    const isEnough = SUMS.length - fresh(SUMS).length >= 4
    return [
      [
        ...(naming !== undefined ? [`* ${other}`] : []),
        ...unused,
        ...(isSquare(number) && !/\bsqrt$/.test(sum) ? ['sqrt'] : []),
        ...(isEnough ? unmet : []),
        ...sums,
      ],
      [
        ...(naming !== undefined ? [`+ ${other}`] : fresh(others.slice(-1).map(name => `- ${name}`))),
        ...sums.filter(idea => idea[0] !== sums[0][0]),
      ],
      [...unmet, ...fresh(functions)],
    ]
  }

  if (kind === 'some text') {
    const more = naming !== undefined ? [`+ ${naming}`] : []
    return [[...more, ...fresh(["+ '!'", "== 'yes'"])], [...fresh(['print']), ...asName], [...unmet, anew]]
  }

  if (kind === 'true or false') return [["if { 'yes' } else { 'no' }"], [...fresh(['== false']), ...asName], unmet]

  if (kind === 'a set') {
    const items = (last.value.match(/-?\d+(\.\d+)?/g) ?? []).map(Number).sort((a, b) => b - a)
    const isTidy = items.every(item => String(item).length < 6)
    const backwards = isTidy && items.length > 1 && items.length < 6 ? [`== [ ${items.join(', ')} ]`] : []
    const maps = [...functions.map(name => `map ${name}`), 'map { * 2 }', 'map { + 1 }', ...(items.every(item => item === 1 || isSquare(item)) ? ['map sqrt'] : []), 'map { + 2 }', 'map { - 1 }']
    return [fresh(maps), [...fresh(backwards), ...asName], [...unmet, anew]]
  }

  if (kind === 'a map') {
    const keys = [...last.value.matchAll(/(?:^\{|,) ([\p{L}_][\p{L}\d_-]*|\d+): /gu)].map(([, key]) => key)
    const unpack = `{ as { ${keys.join(', ')} }; ${keys.slice(0, 2).join(' * ')} }`
    const gossip = keys.length === 2 && last.value.includes('"') ? [`fn"{${keys[1]}} ate {${keys[0]}}"`] : []
    const isNew = !list && !seen.has(gossip.length > 0 ? 'gossip' : 'box')
    const whole = [...gossip, unpack]
    return [
      list ? fresh(['map { .v * 2 }', 'map { .v + 1 }', 'map { .v > 5 }']) : isNew ? [] : whole,
      [`.${list ? keys.at(-1) : keys[0]}`],
      [...(isNew ? whole : []), ...unmet, ...asName],
    ]
  }

  if (kind === 'a function') {
    const known = naming ?? written.match(/^fn (\S+)/)?.[1]
    if (known === undefined) return [asName]
    const arguments_ = ['10', '[ 1, 2, 3 ] map', '{ h: 3, w: 4 }', "{ what: 'my chips', who: 'Dave' }", "'hello'"]
    return [[...arguments_.map(argument => `\n${argument} ${known}`), anew]]
  }

  // An Error goes through the rest of its line untouched, which is worth seeing once.
  return [/\btry$/.test(written) ? ['+ 1'] : [], [], [...unmet, anew]]
}

/** The rest of something that isn't finished. */
function finish(last, fault, { functions, numbers }) {
  const closes = fault.message.match(/ends with `(.)`/)?.[1]
  const after = fault.message.match(/^`(\w+|\.)/)?.[1]
  if (closes !== undefined) return [closes]
  if (fault.message.endsWith('needs a body.')) return ['{ + 2 }']
  if (after === '.') return last?.value.match(/^\{ ([\p{L}_][\p{L}\d_-]*|\d+):/u)?.slice(1) ?? []
  if (after === 'as' || after === 'fn') return after === 'fn' ? ['double'] : ['x']
  if (after === 'if') return ["{ 'yes' }"]
  if (after === 'else') return ["{ 'no' }"]
  if (after === 'map' || after === 'each') return ['{ * 2 }', '{ .v * 2 }', ...functions]
  return [...(last?.kind === 'some text' ? ["'!'"] : []), ...numbers, '2']
}

/** Trying things out stops after this many milliseconds. */
const LONG_ENOUGH = 100

/**
 * Up to three things to write next, one for each place on the paper. `rubbed` is
 * what was last rubbed out there: it comes first, or last when the page is empty
 * and you may be starting afresh. The others are tried, so only `/ 0` goes wrong.
 */
export function offer(text, now, run, { seen = new Set(), rubbed = '' } = {}) {
  const started = performance.now()
  const works = idea => {
    if (idea === '/ 0') return true
    if (performance.now() - started > LONG_ENOUGH) return false
    const { fault } = run(add(text, idea, now))
    return fault === null || fault.unfinished
  }
  const offers = []
  for (const ideas of places(text, now, seen)) {
    const idea = ideas.find(idea => idea !== rubbed && !offers.includes(idea) && works(idea))
    if (idea !== undefined) offers.push(idea)
  }
  if (rubbed === '') return offers
  return text === '' ? [...offers.slice(0, 2), rubbed] : [rubbed, ...offers.slice(0, 2)]
}
