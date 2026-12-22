//! What the browser calls: put text in, get back what every step came to.
#![allow(unsafe_code)] // only for `no_mangle`

use std::cell::RefCell;
use std::fmt::Write;

use crate::fault::{Fault, Kind, Span};
use crate::session::Session;
use crate::value::Value;

/// About a second on a slow phone.
const PATIENCE: u64 = 400_000;
const LONGEST_SHOWN: usize = 3000;

thread_local! {
    /// The text going in, and then the JSON coming out.
    static SHARED: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Makes room for text, and says where to write it.
#[no_mangle]
extern "C" fn room_for(length: usize) -> *mut u8 {
    SHARED.with_borrow_mut(|shared| {
        *shared = vec![0; length];
        shared.as_mut_ptr()
    })
}

/// Runs the text, and says how long the answer is.
#[no_mangle]
extern "C" fn run(seed: u32) -> usize {
    SHARED.with_borrow_mut(|shared| {
        *shared = report(&String::from_utf8_lossy(shared), seed).into_bytes();
        shared.len()
    })
}

#[no_mangle]
extern "C" fn answer() -> *const u8 {
    SHARED.with_borrow(|shared| shared.as_ptr())
}

fn report(text: &str, seed: u32) -> String {
    let mut session = Session::new(seed.into());
    let (steps, unread) = session.read(text);

    let printed = RefCell::new(Vec::new());
    let mut shown = Vec::new();
    let result = session.run(
        &steps,
        PATIENCE,
        &mut |text| printed.borrow_mut().push(quote(text)),
        &mut |step, total, dice| {
            let (kind, value) = match total {
                Ok(Some(value)) => (value.kind(), value.show(dice, LONGEST_SHOWN)),
                Ok(None) => ("nothing", String::new()),
                Err(_) => ("a fault", String::new()),
            };
            shown.push(format!(
                r#"{{{},"kind":{},"value":{}}}"#,
                place(text, &step.span),
                quote(kind),
                quote(&value)
            ));
        },
    );
    let names = session.names.iter().map(|(name, value)| {
        let applies = matches!(value, Value::Function(_));
        format!(r#"{{"name":{},"applies":{applies}}}"#, quote(name))
    });
    format!(
        r#"{{"steps":[{}],"printed":[{}],"names":[{}],"fault":{}}}"#,
        shown.join(","),
        printed.borrow().join(","),
        names.collect::<Vec<_>>().join(","),
        match result.err().or(unread) {
            Some(fault) => fault_json(text, &fault),
            None => "null".to_string(),
        }
    )
}

fn fault_json(text: &str, fault: &Fault) -> String {
    format!(
        r#"{{{},"unfinished":{},"message":{},"help":{}}}"#,
        place(text, &fault.span),
        fault.kind == Kind::Unfinished,
        quote(&fault.message),
        quote(&fault.help)
    )
}

/// JavaScript counts text in UTF-16.
fn place(text: &str, span: &Span) -> String {
    let count = |at: usize| text[..at].encode_utf16().count();
    format!(r#""start":{},"end":{}"#, count(span.start), count(span.end))
}

fn quote(text: &str) -> String {
    let mut quoted = String::from('"');
    for letter in text.chars() {
        match letter {
            '"' | '\\' => quoted.extend(['\\', letter]),
            '\0'..='\x1f' => write!(quoted, "\\u{:04x}", letter as u32).expect("text takes writes"),
            other => quoted.push(other),
        }
    }
    quoted.push('"');
    quoted
}
