//! RARO: `R`unning `Ar`ithmetic with `O`bjects. The README has the rules.
//!
//! A program is a flat list of steps. `parse` reads the steps, and `run` takes
//! them one at a time, handing each the value the last one left.

pub mod fault;
pub mod parse;
pub mod run;
pub mod session;
pub mod step;
pub mod value;

#[cfg(target_arch = "wasm32")]
mod page;
