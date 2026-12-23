//! What the browser calls: put text in, get back what every step came to.
#![allow(unsafe_code)] // only for `no_mangle`

use std::cell::RefCell;
use std::fmt::Write;

use crate::fault::{Fault, Kind, Span};
use crate::session::Session;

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

    let places = Places::new(text);
    let printed = RefCell::new(Vec::new());
    let mut shown = Vec::new();
    let result = session.run(
        &steps,
        PATIENCE,
        &mut |text| printed.borrow_mut().push(quote(text)),
        &mut |step, fresh, total, dice| {
            let (kind, value) = match total {
                Ok(Some(value)) => (value.kind(), value.show(dice, LONGEST_SHOWN)),
                Ok(None) => ("nothing", String::new()),
                Err(_) => ("a fault", String::new()),
            };
            shown.push(format!(
                r#"{{{},"fresh":{fresh},"kind":{},"value":{},"printed":[{}]}}"#,
                places.json(&step.span),
                quote(kind),
                quote(&value),
                printed.take().join(",")
            ));
        },
    );
    // A fault stops everything after it, and those steps are still on the page.
    let stopped = steps[shown.len()..].iter().map(|step| {
        let place = places.json(&step.span);
        let printed = printed.take().join(",");
        format!(r#"{{{place},"fresh":false,"kind":"a fault","value":"","printed":[{printed}]}}"#)
    });
    shown.extend(stopped);
    // What can't be read is the first thing to fix, unless it's still being written.
    let fault = match (unread, result.err()) {
        (Some(unread), Some(fault)) if unread.kind == Kind::Unfinished => Some(fault),
        (unread, fault) => unread.or(fault),
    };
    let names = session.names.iter().map(|(name, value)| {
        format!(
            r#"{{"name":{},"kind":{}}}"#,
            quote(name),
            quote(value.kind())
        )
    });
    format!(
        r#"{{"steps":[{}],"names":[{}],"fault":{}}}"#,
        shown.join(","),
        names.collect::<Vec<_>>().join(","),
        match fault {
            Some(fault) => fault_json(&places, &fault),
            None => "null".to_string(),
        }
    )
}

fn fault_json(places: &Places, fault: &Fault) -> String {
    format!(
        r#"{{{},"unfinished":{},"message":{},"help":{}}}"#,
        places.json(&fault.span),
        fault.kind == Kind::Unfinished,
        quote(&fault.message),
        quote(&fault.help)
    )
}

/// Where each byte of the text is for JavaScript, which counts in UTF-16.
struct Places(Vec<usize>);

impl Places {
    fn new(text: &str) -> Places {
        let mut places = Vec::with_capacity(text.len() + 1);
        let mut at = 0;
        for letter in text.chars() {
            places.resize(places.len() + letter.len_utf8(), at);
            at += letter.len_utf16();
        }
        places.push(at);
        Places(places)
    }

    fn json(&self, span: &Span) -> String {
        format!(
            r#""start":{},"end":{}"#,
            self.0[span.start], self.0[span.end]
        )
    }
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
