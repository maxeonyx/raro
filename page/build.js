// One HTML file with everything inside it: node page/build.js
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

process.chdir(new URL('..', import.meta.url).pathname)
const target = 'wasm32-unknown-unknown'
execFileSync('cargo', ['build', '--release', '--lib', '--target', target], { stdio: 'inherit' })

const text = path => readFileSync(path, 'utf8')
const base64 = path => readFileSync(path).toString('base64')
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')

/** The small part of Markdown that the rules use. */
const inline = markdown =>
  escape(markdown)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(\S[^*]*?)\*/g, '<em>$1</em>')

const rules = [...text('README.md').matchAll(/^\d+\. (.+)$/gm)].map(([, rule]) => `<li>${inline(rule)}</li>`)

/** Two comments, a title and a note, then what to type. The answers are for the tests. */
const lessons = text('page/lessons.rarotest').trim().split(/\n\n+/).map(lesson => {
  const lines = lesson.split('\n')
  const typed = lines.filter(line => /^(>>>|\.\.\.) /.test(line)).map(line => line.slice(4))
  return { title: lines[0].slice(2), note: inline(lines[1].slice(2)), code: typed.join('\n') }
})

const parts = {
  STYLE: text('page/page.css'),
  SCRIPT: text('page/page.js'),
  CODE_FONT: base64('page/fonts/comic-mono.woff2'),
  HAND_FONT: base64('page/fonts/patrick-hand.woff2'),
  WASM: base64(`target/${target}/release/raro.wasm`),
  LESSONS: JSON.stringify(lessons).replaceAll('<', '\\u003c'),
  RULES: rules.join('\n'),
}
const fill = template => template.replace(/\{\{([A-Z_]+)\}\}/g, (_, name) => fill(parts[name]))
mkdirSync('page/dist', { recursive: true })
writeFileSync('page/dist/index.html', fill(text('page/index.html')))
console.log(`page/dist/index.html: ${lessons.length} lessons, ${rules.length} rules`)
