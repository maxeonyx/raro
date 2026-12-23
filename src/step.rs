//! What a line is made of.

use std::rc::Rc;

use crate::fault::Span;
use crate::value::{Key, Value};

pub type Line = Rc<[Step]>;

/// One thing appended to a line. It acts on everything before it.
#[derive(Debug)]
pub struct Step {
    pub span: Span,
    /// It is the first on its line, or in its bracket.
    pub opens: bool,
    pub act: Act,
}

#[derive(Debug)]
pub enum Act {
    /// `5`, `sqrt`, `{ + 2 }`: a value to start from, or a function to apply.
    Thing(Thing),
    /// `+ 2`
    Operate(Operator, Thing),
    /// `.a`
    Field(Key),
    /// `map { + 2 }`
    Map(Thing),
    /// `each print`
    Each(Thing),
    /// `if { 1 } else { 2 }`
    If(Thing, Option<Thing>),
    /// `as three`
    Name(Rc<str>),
    /// `as { a, b }`
    Unpack(Vec<Rc<str>>),
    Try,
    /// `;`
    Forget,
}

/// The one thing an operator takes on its right.
#[derive(Debug)]
pub struct Thing {
    pub span: Span,
    pub form: Form,
}

#[derive(Debug)]
pub enum Form {
    Literal(Value),
    Name(Rc<str>),
    /// `( … )`
    Group(Line),
    /// `[ …, … ]`
    List(Vec<Line>),
    /// `{ a: …, b }`
    Map(Vec<(Key, Line)>),
    /// `{ … }`
    Function(Line),
    /// `f"… {…}"`
    Text(Rc<[Piece]>),
    /// `fn"… {…}"`
    TextFunction(Rc<[Piece]>),
}

#[derive(Debug)]
pub enum Piece {
    Words(String),
    Hole(Line),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Operator {
    Add,
    Subtract,
    Multiply,
    Divide,
    Remainder,
    Equal,
    Different,
    AtMost,
    AtLeast,
    Less,
    More,
}

impl Operator {
    /// Longer symbols come before the shorter ones they start with.
    pub const ALL: [(&'static str, Operator); 11] = [
        ("==", Operator::Equal),
        ("!=", Operator::Different),
        ("<=", Operator::AtMost),
        (">=", Operator::AtLeast),
        ("<", Operator::Less),
        (">", Operator::More),
        ("+", Operator::Add),
        ("-", Operator::Subtract),
        ("*", Operator::Multiply),
        ("/", Operator::Divide),
        ("%", Operator::Remainder),
    ];

    pub fn symbol(self) -> &'static str {
        Operator::ALL
            .iter()
            .find(|(_, operator)| *operator == self)
            .map(|(symbol, _)| *symbol)
            .expect("ALL lists every operator")
    }
}
