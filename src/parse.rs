//! From text to steps, reading forward once.

use std::rc::Rc;

use crate::fault::{Fault, Kind, Span};
use crate::step::{Act, Form, Line, Operator, Piece, Step, Thing};
use crate::value::{Key, Number, Value};

const RESERVED: [&str; 9] = [
    "as", "map", "each", "if", "else", "try", "fn", "true", "false",
];
const MAX_NESTING: usize = 60;

/// Reads `text` from `start` on. When it goes wrong, the steps before that
/// still come back.
pub fn parse(text: &str, start: usize) -> (Vec<Step>, Option<Fault>) {
    let mut reader = Reader {
        text,
        at: start,
        nesting: 0,
    };
    let mut steps = Vec::new();
    let fault = reader.steps(&mut steps).err().or_else(|| {
        let stray = reader.rest().chars().next()?;
        let help = match stray {
            ',' => "Commas go between the things in `[ ]` or `{ }`.",
            _ => "It closes a bracket that was never opened.",
        };
        Some(reader.wrong(
            reader.at,
            format!("This `{stray}` isn't inside anything."),
            help,
        ))
    });
    (steps, fault)
}

/// Letters, digits and `_`, with single dashes inside: `kebab-case`.
pub fn is_name(text: &str) -> bool {
    name_length(text) == text.len() && !text.is_empty() && !RESERVED.contains(&text)
}

/// Spaces, and the invisible letters that come along when text is copied.
fn is_blank(letter: char) -> bool {
    letter.is_whitespace() || matches!(letter, '\u{200b}' | '\u{2060}' | '\u{feff}')
}

fn name_length(text: &str) -> usize {
    let is_letter = |c: char| c.is_alphabetic() || c == '_';
    if !text.starts_with(is_letter) {
        return 0;
    }
    let mut letters = text.char_indices().peekable();
    while let Some((at, letter)) = letters.next() {
        let next = letters.peek().map(|(_, next)| *next);
        let joins = letter == '-' && next.is_some_and(|c| is_letter(c) || c.is_ascii_digit());
        if letter == '?' {
            return at + 1;
        }
        if !(is_letter(letter) || letter.is_numeric() || joins) {
            return at;
        }
    }
    text.len()
}

/// `2`, `-2`, `2.5`, `1e21`
fn number_length(text: &str) -> usize {
    let digits = |from: usize| {
        let rest = text.get(from..).unwrap_or("");
        rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len()
    };
    let sign = usize::from(text.starts_with('-'));
    let mut end = sign + digits(sign);
    if end == sign {
        return 0;
    }
    if text[end..].starts_with('.') && digits(end + 1) > 0 {
        end += 1 + digits(end + 1);
    }
    if text[end..].starts_with('e') {
        let sign = usize::from(text[end + 1..].starts_with('-'));
        let power = digits(end + 1 + sign);
        if power > 0 {
            end += 1 + sign + power;
        }
    }
    end
}

type Read<T> = Result<T, Fault>;

struct Reader<'a> {
    text: &'a str,
    at: usize,
    nesting: usize,
}

impl Reader<'_> {
    fn rest(&self) -> &str {
        &self.text[self.at..]
    }

    fn take(&mut self, expected: &str) -> bool {
        let found = self.rest().starts_with(expected);
        if found {
            self.at += expected.len();
        }
        found
    }

    /// Skips spaces and comments, and says whether that crossed onto a new line.
    fn space(&mut self) -> bool {
        let start = self.at;
        loop {
            let rest = self.rest();
            let blank = rest.len() - rest.trim_start_matches(is_blank).len();
            let comment = if rest.starts_with('#') {
                rest.find('\n').unwrap_or(rest.len())
            } else {
                0
            };
            if blank + comment == 0 {
                return self.text[start..self.at].contains('\n');
            }
            self.at += blank + comment;
        }
    }

    fn peek_word(&self) -> &str {
        &self.rest()[..name_length(self.rest())]
    }

    fn take_word(&mut self, word: &str) -> bool {
        self.peek_word() == word && self.take(word)
    }

    fn wrong(&self, start: usize, message: impl Into<String>, help: &str) -> Fault {
        let next = self.rest().chars().next().map_or(0, char::len_utf8);
        Fault::wrong(start..self.at.max(start + next), message, help)
    }

    fn unfinished(&self, span: Span, message: impl Into<String>, help: &str) -> Fault {
        Fault {
            kind: Kind::Unfinished,
            ..Fault::wrong(span, message, help)
        }
    }

    /// As many steps as there are before the end, a comma or a closing bracket.
    fn steps(&mut self, steps: &mut Vec<Step>) -> Read<()> {
        let mut opens = true;
        loop {
            opens |= self.space();
            if self.rest().is_empty() || self.rest().starts_with([',', ')', ']', '}']) {
                return Ok(());
            }
            self.step(opens, steps)?;
            opens = matches!(
                steps.last(),
                Some(Step {
                    act: Act::Forget,
                    ..
                })
            );
        }
    }

    fn step(&mut self, opens: bool, steps: &mut Vec<Step>) -> Read<()> {
        let start = self.at;
        let defines = self.peek_word() == "fn" && !self.rest()[2..].starts_with(['"', '\'']);
        if defines && !opens {
            return Err(self.wrong(
                start,
                "`fn` has to begin a line.",
                "Put a `;` or a new line before it. Mid-line, `as` names a function too.",
            ));
        }
        if defines {
            return self.definition(steps);
        }
        let act = self.act()?;
        steps.push(Step {
            span: start..self.at,
            opens,
            act,
        });
        Ok(())
    }

    /// `fn foo { … }` is `{ … } as foo`.
    fn definition(&mut self, steps: &mut Vec<Step>) -> Read<()> {
        let start = self.at;
        self.take("fn");
        let name = self.name(start, "fn")?;
        let named = self.at;
        self.space();
        if self.rest().is_empty() {
            return Err(self.unfinished(
                start..named,
                format!("`{name}` needs a body."),
                "Like this: `fn foo { + 2 }`.",
            ));
        }
        if !self.rest().starts_with('{') {
            return Err(self.wrong(
                self.at,
                "A function's body goes in `{ }`.",
                "Like this: `fn foo { + 2 }`. Its argument is what comes before it, so it needs no name.",
            ));
        }
        let function = self.function()?;
        for act in [Act::Thing(function), Act::Name(name)] {
            steps.push(Step {
                span: start..self.at,
                opens: matches!(act, Act::Thing(_)),
                act,
            });
        }
        Ok(())
    }

    fn act(&mut self) -> Read<Act> {
        let start = self.at;
        if self.take(";") {
            return Ok(Act::Forget);
        }
        if self.rest().starts_with('.') {
            return self.field();
        }
        if number_length(self.rest()) == 0 {
            for (symbol, operator) in Operator::ALL {
                if self.take(symbol) {
                    return Ok(Act::Operate(operator, self.thing_after(start, symbol)?));
                }
            }
        }
        if self.take("=") {
            return Err(self.wrong(
                start,
                "RARO has no `=`. It tells you the answer as you go.",
                "To name something, append `as name`. To ask if two things are equal, use `==`.",
            ));
        }
        if self.take_word("map") {
            return Ok(Act::Map(self.thing_after(start, "map")?));
        }
        if self.take_word("each") {
            return Ok(Act::Each(self.thing_after(start, "each")?));
        }
        if self.take_word("try") {
            return Ok(Act::Try);
        }
        if self.take_word("as") {
            return self.naming(start);
        }
        if self.take_word("if") {
            let then = self.thing_after(start, "if")?;
            let after_then = self.at;
            self.space();
            let otherwise = self.at;
            if self.take_word("else") {
                return Ok(Act::If(then, Some(self.thing_after(otherwise, "else")?)));
            }
            self.at = after_then;
            return Ok(Act::If(then, None));
        }
        if self.take(":") {
            return Err(self.wrong(
                start,
                "This `:` isn't after a name in a map.",
                "Like this, with commas between: `{ a: 1, b: 2 }`.",
            ));
        }
        if self.take_word("else") {
            return Err(self.wrong(
                start,
                "This `else` has no `if`.",
                "It goes right after one: `5 > 3 if { 'big' } else { 'small' }`.",
            ));
        }
        Ok(Act::Thing(self.thing()?))
    }

    fn field(&mut self) -> Read<Act> {
        let start = self.at;
        self.take(".");
        self.space();
        match self.key()? {
            Some(key) => Ok(Act::Field(key)),
            None if self.rest().is_empty() => Err(self.unfinished(
                start..start + 1,
                "`.` needs the name of the thing you want.",
                "Like this: `{ a: 1 }.a`.",
            )),
            None => Err(self.wrong(
                start,
                "`.` needs a name on its right.",
                "Like this: `{ a: 1 }.a`.",
            )),
        }
    }

    fn naming(&mut self, operator: usize) -> Read<Act> {
        self.space();
        let start = self.at;
        if !self.take("{") {
            return Ok(Act::Name(self.name(operator, "as")?));
        }
        let mut names = Vec::new();
        loop {
            self.space();
            if self.take("}") {
                return Ok(Act::Unpack(names));
            }
            if !self.rest().is_empty() {
                names.push(self.name(operator, "as {")?);
                self.space();
            }
            if self.rest().is_empty() {
                return Err(self.unclosed(start, "}"));
            }
            if !self.take(",") && !self.rest().starts_with('}') {
                return Err(self.wrong(
                    self.at,
                    "Only names go in here, with commas between.",
                    "Like this: `as { a, b, c }`.",
                ));
            }
        }
    }

    /// The name after an operator, which began at `operator`.
    fn name(&mut self, operator: usize, after: &str) -> Read<Rc<str>> {
        self.space();
        let start = self.at;
        let name: Rc<str> = self.peek_word().into();
        self.at += name.len();
        if is_name(&name) {
            return Ok(name);
        }
        if name.is_empty() && self.rest().is_empty() {
            let message = format!("`{after}` needs a name.");
            return Err(self.unfinished(
                operator..operator + after.len(),
                message,
                "Any word will do: `7 as lucky`.",
            ));
        }
        let message = if name.is_empty() {
            format!("`{after}` needs a name here.")
        } else {
            format!("`{name}` already means something in RARO.")
        };
        Err(self.wrong(start, message, "Any other word will do: `7 as lucky`."))
    }

    /// The thing an operator takes. The operator began at `start`.
    fn thing_after(&mut self, start: usize, operator: &str) -> Read<Thing> {
        self.space();
        let help = match operator {
            "if" | "else" => format!("Give it a function, like `{operator} {{ 'yes' }}`."),
            "map" | "each" => {
                format!("Give it a function, like `{operator} {{ + 2 }}`.")
            }
            _ => format!("Give it a number, a name or a bracket, like `{operator} 2`."),
        };
        if self.rest().is_empty() {
            let message = format!("`{operator}` is waiting for something on its right.");
            return Err(self.unfinished(start..start + operator.len(), message, &help));
        }
        let starts_a_thing = {
            let rest = self.rest();
            let word = self.peek_word();
            rest.starts_with(['(', '[', '{', '\'', '"'])
                || number_length(rest) > 0
                || rest.starts_with("fn\"")
                || (!word.is_empty() && (is_name(word) || word == "true" || word == "false"))
        };
        if !starts_a_thing {
            let message = format!("`{operator}` needs something on its right.");
            return Err(self.wrong(self.at, message, &help));
        }
        self.thing()
    }

    fn thing(&mut self) -> Read<Thing> {
        let start = self.at;
        let form = match self.rest().chars().next() {
            Some('{') => return self.curly(),
            Some('(') => Form::Group(self.nested(Self::group)?),
            Some('[') => Form::List(self.nested(Self::list)?),
            Some('\'' | '"') => Form::Literal(Value::Text(self.quoted()?.into())),
            _ if self.take("fn\"") => Form::TextFunction(self.nested(|r| r.pieces(start))?),
            _ if self.take("f\"") => Form::Text(self.nested(|r| r.pieces(start))?),
            _ if number_length(self.rest()) > 0 => Form::Literal(Value::Number(self.number()?)),
            _ => match self.peek_word() {
                "true" => Form::Literal(Value::Truth(self.take("true"))),
                "false" => Form::Literal(Value::Truth(!self.take("false"))),
                "" => {
                    let stray = self.rest().chars().next().unwrap_or(' ');
                    return Err(self.wrong(
                        start,
                        format!("RARO has no use for `{stray}`."),
                        "The operators are + - * / % == != < > <= >=.",
                    ));
                }
                "f" | "fn" if self.rest().trim_start_matches(['f', 'n']).starts_with('\'') => {
                    return Err(self.wrong(
                        start,
                        "Only double quotes can have holes to fill.",
                        "Like this: `f\"hello {name}\"`.",
                    ))
                }
                name => {
                    let name: Rc<str> = name.into();
                    self.at += name.len();
                    Form::Name(name)
                }
            },
        };
        Ok(Thing {
            span: start..self.at,
            form,
        })
    }

    /// Brackets inside brackets, up to a limit that keeps the stack safe.
    fn nested<T>(&mut self, read: impl FnOnce(&mut Self) -> Read<T>) -> Read<T> {
        let start = self.at;
        if self.nesting == MAX_NESTING {
            return Err(self.wrong(
                start,
                "That's more brackets inside brackets than RARO will read.",
                "Name some of the inside with `as`, and use the names.",
            ));
        }
        self.nesting += 1;
        let result = read(self);
        self.nesting -= 1;
        result
    }

    fn line(&mut self) -> Read<Line> {
        let mut steps = Vec::new();
        self.steps(&mut steps)?;
        Ok(steps.into())
    }

    fn close(&mut self, start: usize, bracket: &str) -> Read<()> {
        self.space();
        if self.take(bracket) {
            return Ok(());
        }
        if self.rest().is_empty() {
            return Err(self.unclosed(start, bracket));
        }
        let found = self.rest().chars().next().unwrap_or(' ');
        Err(self.wrong(
            self.at,
            format!("Expected `{bracket}` here, not `{found}`."),
            "Each bracket closes with its own kind: `( )`, `[ ]`, `{ }`.",
        ))
    }

    fn unclosed(&self, start: usize, bracket: &str) -> Fault {
        self.unfinished(
            start..self.text.len(),
            format!("This is still open. It ends with `{bracket}`."),
            "Keep going!",
        )
    }

    fn group(&mut self) -> Read<Line> {
        let start = self.at;
        self.take("(");
        let line = self.line()?;
        self.close(start, ")")?;
        Ok(line)
    }

    fn list(&mut self) -> Read<Vec<Line>> {
        let start = self.at;
        self.take("[");
        let mut items = Vec::new();
        loop {
            let item = self.line()?;
            let more = self.take(",");
            if !item.is_empty() {
                items.push(item);
            } else if more {
                return Err(self.wrong(
                    self.at - 1,
                    "Nothing comes before this comma.",
                    "Like this: `[ 1, 2, 3 ]`.",
                ));
            }
            if !more {
                self.close(start, "]")?;
                return Ok(items);
            }
        }
    }

    /// A `:` or a `,` makes it a map. Otherwise it is a function.
    fn curly(&mut self) -> Read<Thing> {
        let start = self.at;
        if !self.starts_map() {
            return self.function();
        }
        let entries = self.nested(Self::map)?;
        Ok(Thing {
            span: start..self.at,
            form: Form::Map(entries),
        })
    }

    fn starts_map(&mut self) -> bool {
        let start = self.at;
        self.take("{");
        self.space();
        let has_key = matches!(self.key(), Ok(Some(_)));
        self.space();
        let is_map = self.rest().starts_with(',') || has_key && self.rest().starts_with(':');
        self.at = start;
        is_map
    }

    fn function(&mut self) -> Read<Thing> {
        let start = self.at;
        let line = self.nested(|reader| {
            reader.take("{");
            let line = reader.line()?;
            if reader.rest().starts_with(',') {
                return Err(reader.nameless(reader.at));
            }
            reader.close(start, "}")?;
            Ok(line)
        })?;
        Ok(Thing {
            span: start..self.at,
            form: Form::Function(line),
        })
    }

    fn nameless(&self, start: usize) -> Fault {
        self.wrong(
            start,
            "A comma makes this a map, and in a map everything has a name.",
            "Like this: `{ a: 1, b: 2 }`. For things with no names, use a list: `[ 1, 2 ]`.",
        )
    }

    fn map(&mut self) -> Read<Vec<(Key, Line)>> {
        let start = self.at;
        self.take("{");
        let mut entries = Vec::new();
        self.space();
        if self.take(",") {
            self.close(start, "}")?;
            return Ok(entries);
        }
        loop {
            self.space();
            let key_start = self.at;
            let Some(key) = self.key()? else {
                self.close(start, "}")?;
                return Ok(entries);
            };
            let key_span = key_start..self.at;
            self.space();
            let value = if self.take(":") {
                self.line()?
            } else {
                match &key {
                    Key::Name(name) if is_name(name) => Rc::new([Step {
                        span: key_span.clone(),
                        opens: true,
                        act: Act::Thing(Thing {
                            span: key_span.clone(),
                            form: Form::Name(name.clone()),
                        }),
                    }]),
                    _ if self.rest().starts_with(',') => return Err(self.nameless(key_start)),
                    _ => Rc::new([]) as Line,
                }
            };
            if value.is_empty() {
                let message = format!("`{key}` needs a value.");
                let help = "Like this: `{ a: 1, b: 2 }`.";
                return Err(match self.rest() {
                    "" => self.unfinished(key_span, message, help),
                    _ => self.wrong(key_start, message, help),
                });
            }
            entries.push((key, value));
            if !self.take(",") {
                self.close(start, "}")?;
                return Ok(entries);
            }
        }
    }

    /// A word, a whole number, or text in quotes.
    fn key(&mut self) -> Read<Option<Key>> {
        let start = self.at;
        let rest = self.rest();
        if rest.starts_with(['\'', '"']) {
            return Ok(Some(Key::Name(self.quoted()?.into())));
        }
        let word = name_length(rest);
        let digits = rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        self.at += word.max(digits);
        let found = &self.text[start..self.at];
        if word > 0 {
            return Ok(Some(Key::Name(found.into())));
        }
        if digits == 0 {
            return Ok(None);
        }
        match found.parse() {
            Ok(number) => Ok(Some(Key::Number(number))),
            Err(_) => Err(self.wrong(start, "That key is too long a number.", "Put it in quotes.")),
        }
    }

    fn number(&mut self) -> Read<Number> {
        let start = self.at;
        self.at += number_length(self.rest());
        let parsed = self.text[start..self.at].parse().ok().and_then(Number::new);
        parsed.ok_or_else(|| {
            self.wrong(
                start,
                "That number is too big for RARO.",
                "The biggest is about 1.8e308.",
            )
        })
    }

    fn quoted(&mut self) -> Read<String> {
        let start = self.at;
        let quote = if self.take("'") { '\'' } else { '"' };
        self.at = start + 1;
        let mut words = String::new();
        self.words(start, quote, false, &mut words)?;
        self.at += 1;
        Ok(words)
    }

    /// The inside of an f-string, after its opening quote.
    fn pieces(&mut self, start: usize) -> Read<Rc<[Piece]>> {
        let mut pieces = Vec::new();
        loop {
            let mut words = String::new();
            self.words(start, '"', true, &mut words)?;
            pieces.push(Piece::Words(words));
            if self.take("\"") {
                return Ok(pieces.into());
            }
            let hole = self.at;
            self.take("{");
            let line = self.line()?;
            self.close(hole, "}")?;
            if line.is_empty() {
                return Err(self.wrong(
                    hole,
                    "There's nothing in this hole.",
                    "Put a name in it: `{name}`.",
                ));
            }
            pieces.push(Piece::Hole(line));
        }
    }

    /// Reads up to `quote`, or up to a `{` when there are holes.
    fn words(&mut self, start: usize, quote: char, holes: bool, words: &mut String) -> Read<()> {
        loop {
            let Some(letter) = self.rest().chars().next() else {
                return Err(self.unfinished(
                    start..self.text.len(),
                    format!("This text is still open. It ends with `{quote}`."),
                    "Keep going!",
                ));
            };
            if letter == quote || holes && letter == '{' {
                return Ok(());
            }
            self.at += letter.len_utf8();
            if letter == '\r' && self.rest().starts_with('\n') {
                continue; // Windows ends a line with both.
            }
            if letter != '\\' {
                words.push(letter);
                continue;
            }
            let escaped = self.rest().chars().next();
            self.at += escaped.map_or(0, char::len_utf8);
            match escaped {
                Some('n') => words.push('\n'),
                Some('t') => words.push('\t'),
                Some(other) => words.push(other),
                None => {}
            }
        }
    }
}
