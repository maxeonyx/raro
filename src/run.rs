//! Takes the steps one at a time, carrying one value along.

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use crate::fault::{Fault, Kind, Span};
use crate::step::{Act, Form, Line, Operator, Piece, Step, Thing};
use crate::value::{Body, Builtin, Dice, Function, Key, Names, Number, TooBig, Value};

/// What a line has come to so far: nothing just after a `;`.
pub type Total = Option<Value>;

/// Told of each step, whether it started over, and what it came to.
pub type Watch<'a> = dyn FnMut(&Step, bool, &Result<Total, Fault>, &mut Dice) + 'a;

/// How deep functions can wait on each other. A call that ends a function
/// waits for nothing, so it can go round for as long as it likes.
const MAX_WAITING: usize = 400;

/// Words the notes use, for parts of RARO nobody has built.
const ONLY_SKETCHED: [&str; 12] = [
    "import", "loop", "stdout", "stdin", "readline", "eval", "await", "await?", "listen", "http",
    "race", "all",
];

pub struct Machine<'a> {
    pub dice: &'a mut Dice,
    /// Where `print` goes.
    pub print: &'a mut dyn FnMut(&str),
    /// How much more work it may do.
    pub patience: u64,
    waiting: usize,
}

/// A step either has its answer or ends in a call. Handing the call back means
/// the last step of a function needn't wait on the stack.
enum Next {
    Total(Total),
    Call(Function, Value, Span),
}

type Flow = Result<Next, Fault>;

impl<'a> Machine<'a> {
    pub fn new(dice: &'a mut Dice, print: &'a mut dyn FnMut(&str), patience: u64) -> Self {
        Machine {
            dice,
            print,
            patience,
            waiting: 0,
        }
    }

    /// Runs a whole line, and shows `watch` the total after each step.
    pub fn follow(
        &mut self,
        line: &[Step],
        names: &mut Names,
        start: Total,
        watch: &mut Watch,
    ) -> Result<Total, Fault> {
        let mut total = Ok(start);
        for step in line {
            let fresh = starts_over(step, names);
            let flow = self.step(step, total, names)?;
            total = self.settle(flow);
            watch(step, fresh, &total, self.dice);
        }
        total
    }

    fn line(&mut self, line: &[Step], names: &mut Names) -> Result<Total, Fault> {
        let flow = self.steps(line, names, None);
        self.settle(flow)
    }

    fn steps(&mut self, line: &[Step], names: &mut Names, start: Total) -> Flow {
        let mut flow = Ok(Next::Total(start));
        for step in line {
            let total = self.settle(flow);
            flow = self.step(step, total, names)?;
        }
        flow
    }

    fn settle(&mut self, flow: Flow) -> Result<Total, Fault> {
        match flow? {
            Next::Total(total) => Ok(total),
            Next::Call(function, argument, span) => self.call(function, argument, &span),
        }
    }

    /// The inner result is where the line has got to, faults included, since a
    /// `try` may be coming. The outer one is a fault it is too late to catch.
    fn step(
        &mut self,
        step: &Step,
        total: Result<Total, Fault>,
        names: &mut Names,
    ) -> Result<Flow, Fault> {
        let total = if starts_over(step, names) {
            total?;
            Ok(None)
        } else {
            total
        };
        Ok(match (total, &step.act) {
            (Err(fault), Act::Try) if fault.kind != Kind::Spent => {
                Ok(Next::Total(Some(Value::Error(fault.message.into()))))
            }
            (Err(fault), _) => Err(fault),
            (Ok(Some(error @ Value::Error(_))), act) if !matches!(act, Act::Name(_)) => {
                Ok(Next::Total(Some(error)))
            }
            (Ok(total), act) => self.act(act, total, &step.span, names),
        })
    }

    fn act(&mut self, act: &Act, total: Total, span: &Span, names: &mut Names) -> Flow {
        self.spend(1, span)?;
        let before = match (act, total) {
            (Act::Forget, _) => return Ok(Next::Total(None)),
            (Act::Thing(thing), None) => {
                return self
                    .thing(thing, names)
                    .map(|value| Next::Total(Some(value)))
            }
            (_, None) => {
                return Err(Fault::wrong(
                    span.clone(),
                    "There's nothing before this for it to work on.",
                    "Start with a value: `1 + 2`. A `;` forgets whatever came before it.",
                ))
            }
            (_, Some(before)) => before,
        };
        let after = match act {
            Act::Thing(thing) => {
                return match self.thing(thing, names)? {
                    Value::Function(function) => Ok(Next::Call(function, before, span.clone())),
                    other => Err(side_by_side(&before, &other, span)),
                }
            }
            Act::If(then, otherwise) => {
                let chosen = match (&before, otherwise) {
                    (Value::Truth(true), _) => then,
                    (Value::Truth(false), Some(otherwise)) => otherwise,
                    (Value::Truth(false), None) => return Ok(Next::Total(Some(before))),
                    _ => {
                        return Err(Fault::wrong(
                            span.clone(),
                            format!("`if` wants true or false before it, not {}.", before.kind()),
                            "It goes after a question: `n > 3 if { 'big' }`.",
                        ))
                    }
                };
                let function = self.function(chosen, names)?;
                return Ok(Next::Call(function, before, span.clone()));
            }
            Act::Operate(operator, thing) => match self.thing(thing, names)? {
                error @ Value::Error(_) => error,
                right => {
                    self.spend(before.size().min(right.size()), span)?;
                    operate(*operator, &before, &right, span)?
                }
            },
            Act::Field(key) => field(&before, key, span)?,
            Act::Map(thing) => {
                let function = self.function(thing, names)?;
                self.map(before, function, span)?
            }
            Act::Each(thing) => {
                let function = self.function(thing, names)?;
                for (_, item) in self.items(&before, "each", span)? {
                    self.call(function.clone(), item, span)?;
                }
                before
            }
            Act::Name(name) => {
                let value = before.named(name);
                Rc::make_mut(names).insert(name.clone(), value.clone());
                value
            }
            Act::Unpack(wanted) => {
                for name in wanted {
                    let value = field(&before, &Key::Name(name.clone()), span)?;
                    Rc::make_mut(names).insert(name.clone(), value);
                }
                before
            }
            Act::Try => before,
            Act::Forget => unreachable!("it is handled above"),
        };
        Ok(Next::Total(Some(after)))
    }

    fn map(&mut self, before: Value, function: Function, span: &Span) -> Result<Value, Fault> {
        let mut answers = Vec::new();
        for (key, item) in self.items(&before, "map", span)? {
            let answer = self.call(function.clone(), item, span)?;
            answers.push((key, answer.ok_or_else(|| gave_nothing(span))?));
        }
        match before {
            Value::Map(_) => Value::map(
                answers
                    .into_iter()
                    .filter_map(|(key, answer)| Some((key?, answer)))
                    .collect(),
            ),
            _ => Value::set(answers.into_iter().map(|(_, answer)| answer).collect()),
        }
        .map_err(|TooBig| too_big(span))
    }

    /// The things in a set in any order, or in a map as `{ k, v }` pairs.
    fn items(
        &mut self,
        value: &Value,
        word: &str,
        span: &Span,
    ) -> Result<Vec<(Option<Key>, Value)>, Fault> {
        self.spend(value.size(), span)?;
        match value {
            Value::Set(set) => {
                let items = self.dice.shuffled(&set.items);
                Ok(items.into_iter().map(|item| (None, item.clone())).collect())
            }
            Value::Map(map) => map
                .items
                .iter()
                .map(|(key, value)| {
                    let pair = [("k", key.value()), ("v", value.clone())];
                    let pair = pair.map(|(name, value)| (Key::Name(name.into()), value));
                    let pair = Value::map(pair.into()).map_err(|TooBig| too_big(span))?;
                    Ok((Some(key.clone()), pair))
                })
                .collect(),
            other => Err(Fault::wrong(
                span.clone(),
                format!(
                    "`{word}` goes through a set or a map, and this is {}.",
                    other.kind()
                ),
                format!("Like this: `[ 1, 2, 3 ] {word} {{ + 2 }}`."),
            )),
        }
    }

    fn function(&mut self, thing: &Thing, names: &Names) -> Result<Function, Fault> {
        match self.thing(thing, names)? {
            Value::Function(function) => Ok(function),
            other => Err(Fault::wrong(
                thing.span.clone(),
                format!("This wants to be a function, and it's {}.", other.kind()),
                "A function is `{ }` with some steps in it, like `{ + 2 }`, or the name of one.",
            )),
        }
    }

    fn thing(&mut self, thing: &Thing, names: &Names) -> Result<Value, Fault> {
        let span = &thing.span;
        self.spend(1, span)?;
        let value = match &thing.form {
            Form::Literal(value) => Ok(value.clone()),
            Form::Name(name) => {
                return look_up(name, names).ok_or_else(|| unknown(name, names, span))
            }
            Form::Group(line) => return self.value(line, names, span),
            Form::Set(lines) => {
                let mut items = BTreeSet::new();
                for line in lines {
                    items.insert(self.value(line, names, span)?);
                }
                Value::set(items)
            }
            Form::Map(entries) => {
                let mut items = BTreeMap::new();
                for (key, line) in entries {
                    items.insert(key.clone(), self.value(line, names, span)?);
                }
                Value::map(items)
            }
            Form::Function(line) => Value::function(Body::Line(line.clone()), names.clone()),
            Form::TextFunction(pieces) => {
                Value::function(Body::Text(pieces.clone()), names.clone())
            }
            Form::Text(pieces) => return self.text(pieces, &mut names.clone(), None, span),
        };
        let value = value.map_err(|TooBig| too_big(span))?;
        self.spend(value.size(), span)?;
        Ok(value)
    }

    /// What a bracket comes to. Names made inside it stay inside it.
    fn value(&mut self, line: &Line, names: &Names, span: &Span) -> Result<Value, Fault> {
        self.line(line, &mut names.clone())?
            .ok_or_else(|| gave_nothing(span))
    }

    fn text(
        &mut self,
        pieces: &[Piece],
        names: &mut Names,
        start: Total,
        span: &Span,
    ) -> Result<Value, Fault> {
        let mut text = String::new();
        for piece in pieces {
            match piece {
                Piece::Words(words) => text.push_str(words),
                Piece::Hole(line) => {
                    let flow = self.steps(line, &mut names.clone(), start.clone());
                    let value = self.settle(flow)?.ok_or_else(|| gave_nothing(span))?;
                    self.spend(value.size(), span)?;
                    text.push_str(&value.plain(self.dice));
                }
            }
        }
        Value::text(text).map_err(|TooBig| too_big(span))
    }

    fn call(&mut self, function: Function, argument: Value, span: &Span) -> Result<Total, Fault> {
        if self.waiting == MAX_WAITING {
            return Err(Fault {
                kind: Kind::Spent,
                ..Fault::wrong(
                    span.clone(),
                    format!("{MAX_WAITING} functions deep, and still going down."),
                    "Give it a way to stop, or make the call the last thing it does: then it can go round for ever.",
                )
            });
        }
        self.waiting += 1;
        let result = self.go_round(function, argument, span);
        self.waiting -= 1;
        result
    }

    fn go_round(
        &mut self,
        mut function: Function,
        mut argument: Value,
        span: &Span,
    ) -> Result<Total, Fault> {
        let mut span = span.clone();
        loop {
            let written = match &function {
                Function::Builtin(builtin) => {
                    return self.builtin(*builtin, argument, &span).map(Some)
                }
                Function::Written(written) => written.clone(),
            };
            let mut names = written.names.clone();
            if let Some(name) = &written.own_name {
                Rc::make_mut(&mut names).insert(name.clone(), Value::Function(function));
            }
            match &written.body {
                Body::Text(pieces) => {
                    if let Value::Map(map) = &argument {
                        for (key, value) in &map.items {
                            if let Key::Name(name) = key {
                                Rc::make_mut(&mut names).insert(name.clone(), value.clone());
                            }
                        }
                    }
                    return self
                        .text(pieces, &mut names, Some(argument), &span)
                        .map(Some);
                }
                Body::Line(line) => match self.steps(line, &mut names, Some(argument))? {
                    Next::Total(total) => return Ok(total),
                    Next::Call(next, with, from) => (function, argument, span) = (next, with, from),
                },
            }
        }
    }

    fn builtin(&mut self, builtin: Builtin, argument: Value, span: &Span) -> Result<Value, Fault> {
        match builtin {
            Builtin::Print => {
                self.spend(argument.size(), span)?;
                (self.print)(&argument.plain(self.dice));
                Ok(argument)
            }
            Builtin::Sqrt => match argument {
                Value::Number(number) if number.get() >= 0.0 => {
                    number_or(number.get().sqrt(), span)
                }
                Value::Number(number) => Err(Fault::wrong(
                    span.clone(),
                    format!("{number} has no square root that RARO knows."),
                    "It works from 0 up. Append `try` to carry on with an Error.",
                )),
                other => Err(Fault::wrong(
                    span.clone(),
                    format!("`sqrt` wants a number before it, not {}.", other.kind()),
                    "Like this: `9 sqrt`.",
                )),
            },
            Builtin::Range => self.range(&argument, span),
        }
    }

    /// `3 range` is `{ 1: 1, 2: 2, 3: 3 }`, and `{ start: 5, end: 7 } range`
    /// is `{ 1: 5, 2: 6, 3: 7 }`.
    fn range(&mut self, argument: &Value, span: &Span) -> Result<Value, Fault> {
        let end_at = |name: &str| match field(argument, &Key::Name(name.into()), span) {
            Ok(Value::Number(number)) => Some(number.get()),
            _ => None,
        };
        let ends = match argument {
            Value::Number(end) => (Some(1.0), Some(end.get())),
            _ => (end_at("start"), end_at("end")),
        };
        let (Some(start), Some(end)) = ends else {
            return Err(Fault::wrong(
                span.clone(),
                "`range` wants to know where to stop.",
                "Like this: `5 range`, or `{ start: 3, end: 5 } range`.",
            ));
        };
        let count = (end - start + 1.0).floor().max(0.0);
        if count > 1e6 {
            return Err(too_big(span));
        }
        self.spend(count as usize, span)?;
        let mut items = BTreeMap::new();
        for step in 0..count as u64 {
            items.insert(Key::Number(step + 1), number_or(start + step as f64, span)?);
        }
        Value::map(items).map_err(|TooBig| too_big(span))
    }

    fn spend(&mut self, work: usize, span: &Span) -> Result<(), Fault> {
        match self.patience.checked_sub(work as u64) {
            Some(left) => {
                self.patience = left;
                Ok(())
            }
            None => {
                self.patience = 0;
                Err(Fault {
                    kind: Kind::Spent,
                    ..Fault::wrong(
                        span.clone(),
                        "This was still going after a very long time, so it was stopped here.",
                        "Something that calls itself needs a way to stop: `n == 0 if { 'done' } else { … }`.",
                    )
                })
            }
        }
    }
}

/// `;` does, and so does a line or a bracket that begins with a value. One that
/// begins with an operator or a function's name carries on.
fn starts_over(step: &Step, names: &Names) -> bool {
    match &step.act {
        Act::Forget => true,
        Act::Thing(thing) if step.opens => match &thing.form {
            Form::Name(name) => !matches!(look_up(name, names), Some(Value::Function(_))),
            _ => true,
        },
        _ => false,
    }
}

fn look_up(name: &str, names: &Names) -> Option<Value> {
    let builtin = |builtin| Some(Value::Function(Function::Builtin(builtin)));
    names.get(name).cloned().or_else(|| match name {
        "sqrt" => builtin(Builtin::Sqrt),
        "print" => builtin(Builtin::Print),
        "range" => builtin(Builtin::Range),
        _ => None,
    })
}

fn unknown(name: &str, names: &Names, span: &Span) -> Fault {
    let parts: Vec<&str> = name.split('-').collect();
    if parts.len() > 1
        && parts
            .iter()
            .all(|part| look_up(part, names).is_some() || part.parse::<f64>().is_ok())
    {
        return Fault::wrong(
            span.clone(),
            format!("`{name}` is one name, and nothing is called that."),
            format!(
                "To subtract, give the minus some room: `{}`.",
                parts.join(" - ")
            ),
        );
    }
    if ONLY_SKETCHED.contains(&name) {
        return Fault::wrong(
            span.clone(),
            format!("`{name}` is only an idea so far. RARO can't do it yet."),
            "The README says what works today.",
        );
    }
    Fault::wrong(
        span.clone(),
        format!("Nothing is called `{name}` yet."),
        format!("A name works once you've written it: `5 as {name}; {name}`. For text, use quotes: `'{name}'`."),
    )
}

fn field(value: &Value, key: &Key, span: &Span) -> Result<Value, Fault> {
    let Value::Map(map) = value else {
        return Err(Fault::wrong(
            span.clone(),
            format!("There's no `{key}` in {}: only a map has names inside.", value.kind()),
            "`.` looks in everything before it. To look in one thing first, use brackets: `5 + (it.a)`.",
        ));
    };
    map.items.get(key).cloned().ok_or_else(|| {
        let keys: Vec<String> = map
            .items
            .keys()
            .take(8)
            .map(|key| format!("`{key}`"))
            .collect();
        Fault::wrong(
            span.clone(),
            format!("There's no `{key}` in this map."),
            match keys.is_empty() {
                true => "It's empty. Append `try` to carry on with an Error.".to_string(),
                false => format!(
                    "It has {}. Or append `try` to carry on with an Error.",
                    keys.join(", ")
                ),
            },
        )
    })
}

fn operate(operator: Operator, left: &Value, right: &Value, span: &Span) -> Result<Value, Fault> {
    use Operator::*;
    let truth = |truth| Ok(Value::Truth(truth));
    match (operator, left, right) {
        (Equal, _, _) => truth(left == right),
        (Different, _, _) => truth(left != right),
        (Less, Value::Number(_), Value::Number(_)) | (Less, Value::Text(_), Value::Text(_)) => {
            truth(left < right)
        }
        (More, Value::Number(_), Value::Number(_)) | (More, Value::Text(_), Value::Text(_)) => {
            truth(left > right)
        }
        (AtMost, Value::Number(_), Value::Number(_)) | (AtMost, Value::Text(_), Value::Text(_)) => {
            truth(left <= right)
        }
        (AtLeast, Value::Number(_), Value::Number(_))
        | (AtLeast, Value::Text(_), Value::Text(_)) => truth(left >= right),
        (Add, Value::Text(left), Value::Text(right)) => {
            Value::text(format!("{left}{right}")).map_err(|TooBig| too_big(span))
        }
        (Divide | Remainder, Value::Number(_), Value::Number(zero)) if zero.get() == 0.0 => {
            Err(Fault::wrong(
                span.clone(),
                "Nothing divides by 0.",
                "Not even here. Append `try` to carry on with an Error.",
            ))
        }
        (Add, Value::Number(left), Value::Number(right)) => {
            number_or(left.get() + right.get(), span)
        }
        (Subtract, Value::Number(left), Value::Number(right)) => {
            number_or(left.get() - right.get(), span)
        }
        (Multiply, Value::Number(left), Value::Number(right)) => {
            number_or(left.get() * right.get(), span)
        }
        (Divide, Value::Number(left), Value::Number(right)) => {
            number_or(left.get() / right.get(), span)
        }
        (Remainder, Value::Number(left), Value::Number(right)) => {
            number_or(left.get().rem_euclid(right.get()), span)
        }
        _ => {
            let symbol = operator.symbol();
            let help = match (left, right) {
                (_, Value::Function(_)) => {
                    format!("To use a function, write it after its argument, without the `{symbol}`: `9 sqrt`.")
                }
                (Value::Function(_), _) => {
                    "A function goes after its argument: `9 sqrt`.".to_string()
                }
                (_, Value::Map(_)) => {
                    format!("To look inside the map first, use brackets: `{symbol} (it.a)`.")
                }
                (Value::Text(_), _) | (_, Value::Text(_)) => {
                    "To put things in text, name them and use an f-string: `5 as n; f\"n is {n}\"`."
                        .to_string()
                }
                (Value::Set(_), _) => {
                    format!("To do it to each thing inside: `map {{ {symbol} 2 }}`.")
                }
                _ => format!("`{symbol}` works on two numbers."),
            };
            Err(Fault::wrong(
                span.clone(),
                format!(
                    "`{symbol}` can't take {} and {}.",
                    left.kind(),
                    right.kind()
                ),
                help,
            ))
        }
    }
}

fn number_or(number: f64, span: &Span) -> Result<Value, Fault> {
    Number::new(number)
        .map(Value::Number)
        .ok_or_else(|| too_big(span))
}

fn side_by_side(before: &Value, after: &Value, span: &Span) -> Fault {
    let help = match after {
        Value::Number(number) if number.get() < 0.0 => {
            format!(
                "`{number}` is one number. To subtract, give the minus some room: `- {}`.",
                -number.get()
            )
        }
        _ if matches!(before, Value::Function(_)) => {
            "A function goes after its argument: `9 sqrt`. A `;` or a new line starts again."
                .to_string()
        }
        _ => "An operator joins them, like `+`. A `;` or a new line starts again.".to_string(),
    };
    Fault::wrong(
        span.clone(),
        format!(
            "This is {}, right after {}, with nothing to join them.",
            after.kind(),
            before.kind()
        ),
        help,
    )
}

fn gave_nothing(span: &Span) -> Fault {
    Fault::wrong(
        span.clone(),
        "This comes to nothing, and a value is needed.",
        "It's empty, or it ends with a `;`, which forgets what came before.",
    )
}

fn too_big(span: &Span) -> Fault {
    Fault::wrong(
        span.clone(),
        "The answer is too big for RARO to hold.",
        "Append `try` to carry on with an Error.",
    )
}
