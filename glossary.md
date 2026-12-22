# Raro Glossary

Translations between Raro idioms and more conventional languages like Python.

| Concept | Raro | Python | Notes |
| --- | --- | --- | --- |
| Function call | `n fib` | `fib(n)` | Raro uses postfix function application. |
| Infix arithmetic | `n - 1` | `n - 1` | Operators remain infix with no precedence; group with parentheses. |
| No precedence example | `n - 1 * 3` | `(n - 1) * 3` | Raro evaluates left-to-right, so Python needs parentheses to match. |
| Conditional | `n > 3 if { 'big' } else { 'small' }` | `'big' if n > 3 else 'small'` | `if` follows the condition. |
| Loop over range | `{ start: 1, end: 100 } range each { .v print }` | `for n in range(1, 101): print(n)` | `range` is ordered, so it is a map with numeric keys, and `each` gets `{ k, v }` pairs. |
| Binding | `n * 2 as double` | `double = n * 2` | `as` appends a binding to the stream. |
| Higher-order map | `[ 1, 2, 3 ] map print` | `set(map(print, {1, 2, 3}))` | `map` takes a function on its right: a name, or `{ }`. A set in, a set out. |
| Kebab-case identifier | `my-var` | `my_var` / `myVar` | `a-b` is one name; `a - b` subtracts. |

### Higher-order example

```
{ * 5 } as times-five;
{ as f; { as value; [ value f, value f f ] } } as apply-twice;
2 (times-five apply-twice) # => [ 10, 50 ]
```

This showcases function values and postfix application. The brackets matter: `2 times-five apply-twice` would apply `apply-twice` to 10.

