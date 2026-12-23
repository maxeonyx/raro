# RARO

Return to the intuitive thought patterns of your pre-sullied mind.

## `R`unning `Ar`ithmetic with `O`bjects

**Have you ever done maths like this?**

```python
1 + 2 = 3

+ 3 = 6

+ 9 = 15
```

Did your teachers at school brainwash you into a 6-letter acronym instead?

- B.O.D.M.A.S.
- P.E.M.D.A.S.
- B.I.D.M.A.S.
- B.A.D.A.S.S.
- D.A.D.B.O.D.
- B.E.D.M.A.S.

Enough of such gaslighting. Free yourself from order. Never
retrace your steps.

*RARO* is an "append only" programming language which lets you program in the same
way that you think - forward!

## Running Arithmetic

```python
>>> 1
1
```

```python
>>> 1 + 2
3
```

```python
>>> 1 + 2 * 3
9
```

✅✅✅

## With Objects

```python
>>> { a: 1 }.a
1
```

```python
>>> { a: 1 }.b try + 2
Error( ... )
>>> { a: 1 }.a try + 2
3
```

## Quirks

### Append variable bindings anywhere with `as`

```python
>>> 1 + 2 as three + 4 as seven
7
>>> three + seven
10
```

### Kebab-case identifiers

`a-b` is one name, while `a - b` subtracts.

```python
>>> 1 as a-b
1
>>> a-b
1
>>> 5 as a; 2 as b; a - b
3
```

### Functions have one implicit argument

(Similar to [Nix](https://nix.dev/manual/nix/2.18/language/), but even more terse)

```rust
>>> fn foo {
...     ## Adds two to its argument.
...     + 2
... }
<function>
```

That is just syntactic sugar for:

```rust
>>> { + 2 } as foo
<function>
```

But, we can unpack the default argument to simulate multiple parameters:

```rust
>>> fn bar {
...     as { a, b, c }; # Expects the implicit argument to be a map, and binds
...                     # keys a, b, c to variables.
...     ## Use "FEMDAD" or whatever with ( )
...     a + (b * c)
... }
<function>
```

### `[]` is an *un-ordered* set

```python
>>> [ 1, 2, 3, 4, 5 ]
[ 4, 2, 1, 3, 5 ]
# Order is randomized in debug mode, to prevent the programmer from accidentally relying on it (via side-effects).
```

```python
# map built-in takes an anonymous function
>>> [ 1, 2, 3, 4, 5 ] map { + 2 }
[ 7, 4, 5, 6, 3 ]
```

We recognize that ordering is a commonly observable side effect of parallelism,
and prevent the programmer from observing it. This reserves the ability to safely
parallelize the `map` built-in.

If ordering is needed, use a map with numeric keys:

```rust
>>> { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 } as ordered
{ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }
# map is shown sorted by its keys

# `map` over an ordered set (a `struct`) provides { k, v } pair structs.
>>> ordered map { .v + 2 } # . is simply an operator on the previous expression, implicitly a struct.
{ 1: 3, 2: 4, 3: 5, 4: 6, 5: 7 }
```

Ordering is needed much less than you think when programming in a functional
style.

## The rules

All of them:

1. **A line is a running total.** Each thing you append acts on *everything before it*, and passes its answer on. There is no precedence, so there is none to remember.
2. **An operator takes one thing on its right:** a number, some text, a name, or a bracket. If you want more over there, use `( )`: `5 + box.w` looks for the `w` in `5 + box`, so say `5 + (box.w)`. The operators are `+ - * / %`, `== != < > <= >=`, `.`, `as`, `map`, `each`, and `if`, which may take an `else` as well.
3. **A function goes after its argument.** `n - 1 fib` is the `fib` of `n - 1`, and `9 sqrt sqrt` is the `sqrt` of the `sqrt` of 9. Three come with RARO: `sqrt`, `print`, and `range`, which counts: `5 range` is `{ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }`, and `{ start: 3, end: 5 } range` starts from 3.
4. **`{ }` with a `:` or a `,` straight inside it is a map. Any other `{ }` is a function,** and its total starts out as its argument. `fn foo { + 2 }` is just `{ + 2 } as foo`.
5. **`[ ]` is a set:** each thing once, in no order. `map` does a function to each thing and makes a set of the answers. `each` does it and gives you back what you had. From a map, they take `{ k, v }` pairs in order of `k`, and `map` makes a map with the same keys.
6. **A new line carries on if it starts with an operator or a function's name. Otherwise it starts over.** So does the inside of a `{ }`: `{ + 2 }` adds to its argument, `{ 2 }` ignores it. `;` ends a line wherever you are, and forgets the total.
7. **`as` names the total and passes it on.** Names made inside `{ }` stay inside. Nothing you've already written changes its meaning: a function keeps the names it could see when you wrote it.
8. **When something goes wrong, the rest of the line is skipped, up to a `try`,** which makes an `Error` of it. The steps after that skip the `Error`, and the next line gets its turn. If the line ends with no `try`, everything stops there.
9. **A minus sign needs its space.** `a - 2` subtracts, `a-2` is a name, and `-2` is a number.
10. **Text goes in quotes,** `'like this'`. In `f"hello {name}"` the hole is filled in. `fn"hello {name}"` is a function that fills it in from a map: `{ name: 'you' } fn"hello {name}"`.

## Trying it out

[Play with it in your browser](https://maxeonyx.com/raro/), or run it here:

```powershell
cargo run
cargo run -- examples/fizz-buzz.raro
```

A file is a function too. Give it an argument:

```powershell
cargo run -- examples/add-five.raro 3
```

`cargo test` runs every example in this README, the glossary, `examples/` and `tests/`. `node page/build.js` makes the browser page, `page/dist/index.html`, and then `node --test` checks how it lays out your sums and what it offers next.

If you're using Nix, the flake also defines a default package and standard Rust checks:

```powershell
nix build
nix flake check
```

## Further Reading

See the [Glossary](glossary.md) for translations between Raro and other languages.

- [Concurrency and Memory](concurrency-and-memory.md) when thinking about cancellation, stack management, and how the runtime should size and reserve memory.
- [Structured Concurrency in Raro](structured-concurrency.md) when exploring how `all`, `race`, and cancellation should compose across nested tasks.
- [Error handling versus error reporting](error-handling-and-reporting.md) when separating control-flow failures from diagnostics meant for logs, terminals, or UIs.
- [Built-in Geometric Algebra Library](geometric-algebra.md) when considering the built-in GA module's typing model, aliases, and documentation approach.
