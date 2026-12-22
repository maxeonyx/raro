//! What went wrong, where, and what would work.

use std::ops::Range;

pub type Span = Range<usize>;

#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    /// The text stopped too soon, and more of it could still make sense.
    Unfinished,
    Wrong,
    /// It ran too long or too deep. `try` doesn't catch this.
    Spent,
}

#[derive(Debug, Clone)]
pub struct Fault {
    pub kind: Kind,
    pub span: Span,
    pub message: String,
    pub help: String,
}

impl Fault {
    pub fn wrong(span: Span, message: impl Into<String>, help: impl Into<String>) -> Fault {
        Fault {
            kind: Kind::Wrong,
            span,
            message: message.into(),
            help: help.into(),
        }
    }

    /// The line it happened on, with the place underlined, then the words.
    pub fn explain(&self, text: &str) -> String {
        let line_start = text[..self.span.start].rfind('\n').map_or(0, |at| at + 1);
        let line = text[line_start..].lines().next().unwrap_or("");
        let before = text[line_start..self.span.start].chars().count();
        let end = self.span.end.min(line_start + line.len());
        let width = text[self.span.start..end.max(self.span.start)]
            .chars()
            .count();
        format!(
            "    {line}\n    {}{}\n{}\n{}",
            " ".repeat(before),
            "^".repeat(width.max(1)),
            self.message,
            self.help
        )
    }
}
