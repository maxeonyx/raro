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
        let before = &text[line_start..self.span.start];
        let end = self.span.end.min(line_start + line.len());
        let width = text[self.span.start..end.max(self.span.start)]
            .chars()
            .map(columns)
            .sum::<usize>();
        let before: String = before
            .chars()
            .map(|letter| match letter {
                '\t' => "\t",
                letter => &"  "[..columns(letter)],
            })
            .collect();
        format!(
            "    {line}\n    {before}{}\n{}\n{}",
            "^".repeat(width.max(1)),
            self.message,
            self.help
        )
    }
}

/// How wide a terminal draws a letter, near enough to point under it.
fn columns(letter: char) -> usize {
    match letter {
        // Accents and other marks that sit on the letter before.
        '\u{300}'..='\u{36f}'
        | '\u{200b}'..='\u{200f}'
        | '\u{2060}'
        | '\u{fe00}'..='\u{fe0f}'
        | '\u{feff}'
        | '\u{1f3fb}'..='\u{1f3ff}' => 0,
        // Chinese, Japanese, Korean, and emoji.
        '\u{1100}'..='\u{115f}'
        | '\u{2e80}'..='\u{a4cf}'
        | '\u{ac00}'..='\u{d7a3}'
        | '\u{f900}'..='\u{faff}'
        | '\u{fe30}'..='\u{fe6f}'
        | '\u{ff00}'..='\u{ff60}'
        | '\u{ffe0}'..='\u{ffe6}'
        | '\u{1f300}'..='\u{1faff}'
        | '\u{20000}'..='\u{3fffd}' => 2,
        _ => 1,
    }
}
