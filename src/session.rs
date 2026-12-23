//! One sitting: everything typed so far, the names it made, and the last value.

use crate::fault::Fault;
use crate::parse::parse;
use crate::run::{Machine, Total, Watch};
use crate::step::Step;
use crate::value::{Dice, Names, Value};

pub struct Session {
    /// Like everything in RARO, this is only ever appended to.
    pub text: String,
    pub dice: Dice,
    pub names: Names,
    total: Total,
}

impl Session {
    /// `seed` decides the order sets come out in.
    pub fn new(seed: u64) -> Session {
        Session {
            text: String::new(),
            dice: Dice::new(seed),
            names: Names::default(),
            total: None,
        }
    }

    /// Reads `typed` as the next lines. The steps before a fault still come back.
    pub fn read(&mut self, typed: &str) -> (Vec<Step>, Option<Fault>) {
        let start = self.text.len();
        self.text.push_str(typed);
        self.text.push('\n');
        parse(&self.text[..start + typed.len()], start)
    }

    /// Runs steps on from the last value. A fault leaves everything as it was.
    pub fn run(
        &mut self,
        steps: &[Step],
        patience: u64,
        print: &mut dyn FnMut(&str),
        watch: &mut Watch,
    ) -> Result<Total, Fault> {
        let mut names = self.names.clone();
        let mut machine = Machine::new(&mut self.dice, print, patience);
        self.total = machine.follow(steps, &mut names, self.total.clone(), watch)?;
        self.names = names;
        Ok(self.total.clone())
    }

    /// Reads and runs, for as long as it takes.
    pub fn enter(&mut self, typed: &str, print: &mut dyn FnMut(&str)) -> Result<Total, Fault> {
        match self.read(typed) {
            (_, Some(fault)) => Err(fault),
            (steps, None) if steps.is_empty() => Ok(None),
            (steps, None) => self.run(&steps, u64::MAX, print, &mut |_, _, _, _| {}),
        }
    }

    pub fn show(&mut self, value: &Value) -> String {
        value.show(&mut self.dice, usize::MAX - 1)
    }
}
