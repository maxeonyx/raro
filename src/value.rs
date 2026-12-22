//! What a step can leave behind.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::rc::Rc;

use crate::step::{Line, Piece};

pub type Names = Rc<BTreeMap<Rc<str>, Value>>;

/// Values have an order so that sets can hold them, whatever they are.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Value {
    Number(Number),
    Truth(bool),
    Text(Rc<str>),
    Set(Rc<Bulk<BTreeSet<Value>>>),
    Map(Rc<Bulk<BTreeMap<Key, Value>>>),
    Function(Function),
    /// What `try` makes of a fault.
    Error(Rc<str>),
}

/// Always finite, and never `-0`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Number(f64);

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Key {
    Number(u64),
    Name(Rc<str>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Builtin {
    Sqrt,
    Print,
    Range,
}

#[derive(Debug, Clone)]
pub enum Function {
    Builtin(Builtin),
    Written(Rc<Written>),
}

#[derive(Debug)]
pub struct Written {
    pub body: Body,
    /// The names it could see where it was written.
    pub names: Names,
    /// The first name it was given, which its own body can use.
    pub own_name: Option<Rc<str>>,
    depth: usize,
}

#[derive(Debug, Clone)]
pub enum Body {
    Line(Line),
    Text(Rc<[Piece]>),
}

/// Contents that know how much they hold and how deep they go. Without a limit
/// on both, one short line could fill the memory or the stack.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Bulk<T> {
    pub items: T,
    size: usize,
    depth: usize,
}

pub struct TooBig;

const MAX_SIZE: usize = 1_000_000;
const MAX_DEPTH: usize = 1000;

impl Value {
    pub fn text(text: impl Into<Rc<str>>) -> Result<Value, TooBig> {
        let text = text.into();
        if text.len() > MAX_SIZE {
            return Err(TooBig);
        }
        Ok(Value::Text(text))
    }

    pub fn set(items: BTreeSet<Value>) -> Result<Value, TooBig> {
        let (size, depth) = measure(items.iter())?;
        Ok(Value::Set(Rc::new(Bulk { items, size, depth })))
    }

    pub fn map(items: BTreeMap<Key, Value>) -> Result<Value, TooBig> {
        let (size, depth) = measure(items.values())?;
        Ok(Value::Map(Rc::new(Bulk { items, size, depth })))
    }

    pub fn function(body: Body, names: Names) -> Result<Value, TooBig> {
        let depth = names.values().map(depth_of).max().unwrap_or(0) + 1;
        if depth > MAX_DEPTH {
            return Err(TooBig);
        }
        Ok(Value::Function(Function::Written(Rc::new(Written {
            body,
            names,
            own_name: None,
            depth,
        }))))
    }

    /// A function learns the first name it is given, so that it can call itself.
    pub fn named(self, name: &Rc<str>) -> Value {
        match self {
            Value::Function(Function::Written(written)) if written.own_name.is_none() => {
                Value::Function(Function::Written(Rc::new(Written {
                    body: written.body.clone(),
                    names: written.names.clone(),
                    own_name: Some(name.clone()),
                    depth: written.depth,
                })))
            }
            other => other,
        }
    }

    /// How many values are in it, counting itself and the letters of text.
    pub fn size(&self) -> usize {
        match self {
            Value::Text(text) | Value::Error(text) => 1 + text.len(),
            Value::Set(set) => set.size,
            Value::Map(map) => map.size,
            Value::Number(_) | Value::Truth(_) | Value::Function(_) => 1,
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            Value::Number(_) => "a number",
            Value::Truth(_) => "true or false",
            Value::Text(_) => "some text",
            Value::Set(_) => "a set",
            Value::Map(_) => "a map",
            Value::Function(_) => "a function",
            Value::Error(_) => "an Error",
        }
    }

    /// As it would be typed. Sets come out in a random order, on purpose.
    pub fn show(&self, dice: &mut Dice, limit: usize) -> String {
        let mut out = String::new();
        self.write(&mut out, dice, limit);
        if out.len() > limit {
            let end = (0..=limit).rev().find(|at| out.is_char_boundary(*at));
            out.truncate(end.unwrap_or(0));
            out.push('…');
        }
        out
    }

    /// Text as it is, and anything else as it would be typed.
    pub fn plain(&self, dice: &mut Dice) -> String {
        match self {
            Value::Text(text) => text.to_string(),
            other => other.show(dice, usize::MAX - 1),
        }
    }

    fn write(&self, out: &mut String, dice: &mut Dice, limit: usize) {
        match self {
            _ if out.len() > limit => {}
            Value::Number(number) => out.push_str(&number.to_string()),
            Value::Truth(truth) => out.push_str(if *truth { "true" } else { "false" }),
            Value::Text(text) => write_quoted(out, text),
            Value::Function(_) => out.push_str("<function>"),
            Value::Error(message) => out.push_str(&format!("Error( {message} )")),
            Value::Set(set) => {
                let mut separator = "[ ";
                for item in dice.shuffled(&set.items) {
                    if out.len() > limit {
                        return;
                    }
                    out.push_str(separator);
                    item.write(out, dice, limit);
                    separator = ", ";
                }
                out.push_str(if set.items.is_empty() { "[ ]" } else { " ]" });
            }
            Value::Map(map) => {
                let mut separator = "{ ";
                for (key, value) in &map.items {
                    if out.len() > limit {
                        return;
                    }
                    out.push_str(separator);
                    out.push_str(&format!("{key}: "));
                    value.write(out, dice, limit);
                    separator = ", ";
                }
                out.push_str(if map.items.is_empty() { "{,}" } else { " }" });
            }
        }
    }
}

fn measure<'a>(values: impl Iterator<Item = &'a Value>) -> Result<(usize, usize), TooBig> {
    let (mut size, mut depth) = (1, 1);
    for value in values {
        size += value.size();
        depth = depth.max(1 + depth_of(value));
        if size > MAX_SIZE || depth > MAX_DEPTH {
            return Err(TooBig);
        }
    }
    Ok((size, depth))
}

fn depth_of(value: &Value) -> usize {
    match value {
        Value::Set(set) => set.depth,
        Value::Map(map) => map.depth,
        Value::Function(Function::Written(function)) => function.depth,
        _ => 0,
    }
}

fn write_quoted(out: &mut String, text: &str) {
    out.push('"');
    for letter in text.chars() {
        match letter {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            other => out.push(other),
        }
    }
    out.push('"');
}

impl Number {
    /// Nothing, when the sum has no answer that fits.
    pub fn new(number: f64) -> Option<Number> {
        number.is_finite().then_some(Number(number + 0.0))
    }

    pub fn get(self) -> f64 {
        self.0
    }
}

impl Eq for Number {}

impl PartialOrd for Number {
    fn partial_cmp(&self, other: &Number) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Number {
    fn cmp(&self, other: &Number) -> Ordering {
        self.0.total_cmp(&other.0)
    }
}

impl fmt::Display for Number {
    fn fmt(&self, out: &mut fmt::Formatter) -> fmt::Result {
        let size = self.0.abs();
        if size >= 1e21 || (size > 0.0 && size < 1e-6) {
            write!(out, "{:e}", self.0)
        } else {
            write!(out, "{}", self.0)
        }
    }
}

impl Key {
    pub fn value(&self) -> Value {
        match self {
            Key::Number(number) => Value::Number(Number(*number as f64)),
            Key::Name(name) => Value::Text(name.clone()),
        }
    }
}

impl fmt::Display for Key {
    fn fmt(&self, out: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Key::Number(number) => number.fmt(out),
            Key::Name(name) if crate::parse::is_name(name) => out.write_str(name),
            Key::Name(name) => {
                let mut quoted = String::new();
                write_quoted(&mut quoted, name);
                out.write_str(&quoted)
            }
        }
    }
}

/// Two functions are the same only when they are the very same one.
impl Function {
    fn identity(&self) -> Result<Builtin, *const Written> {
        match self {
            Function::Builtin(builtin) => Ok(*builtin),
            Function::Written(written) => Err(Rc::as_ptr(written)),
        }
    }
}

impl PartialEq for Function {
    fn eq(&self, other: &Function) -> bool {
        self.identity() == other.identity()
    }
}

impl Eq for Function {}

impl PartialOrd for Function {
    fn partial_cmp(&self, other: &Function) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Function {
    fn cmp(&self, other: &Function) -> Ordering {
        self.identity().cmp(&other.identity())
    }
}

/// Where the random order of sets comes from (xorshift).
pub struct Dice(u64);

impl Dice {
    pub fn new(seed: u64) -> Dice {
        Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    fn roll(&mut self, sides: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        ((self.0 >> 32) as usize) % sides
    }

    pub fn shuffled<'a, T>(&mut self, items: &'a BTreeSet<T>) -> Vec<&'a T> {
        let mut items: Vec<&T> = items.iter().collect();
        for last in (1..items.len()).rev() {
            items.swap(last, self.roll(last + 1));
        }
        items
    }
}
