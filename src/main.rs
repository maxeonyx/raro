use std::hash::{BuildHasher, RandomState};
use std::io::{self, Write};
use std::process::ExitCode;
use std::{env, fs};

use raro::fault::Kind;
use raro::session::Session;

const USAGE: &str = "\
raro              try things out, one line at a time
raro FILE         run a file
raro FILE VALUE   run a file on a value: raro examples/add-five.raro 3";

fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let arguments: Vec<&str> = arguments.iter().map(String::as_str).collect();
    let result = match arguments[..] {
        ["-h" | "--help"] => {
            println!("{USAGE}");
            Ok(())
        }
        [] => prompt().map_err(|error| format!("The terminal stopped working: {error}")),
        [file] => run_file(file, None),
        [file, value] => run_file(file, Some(value)),
        _ => Err(USAGE.to_string()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

fn new_session() -> Session {
    Session::new(RandomState::new().hash_one("dice"))
}

fn run_file(file: &str, value: Option<&str>) -> Result<(), String> {
    let program =
        fs::read_to_string(file).map_err(|error| format!("Can't read {file}: {error}"))?;
    let mut session = new_session();
    let mut answer = None;
    for text in value.into_iter().chain([program.as_str()]) {
        let result = session.enter(text, &mut |text| println!("{text}"));
        answer = result.map_err(|fault| fault.explain(&session.text))?;
    }
    if let Some(value) = answer {
        println!("{}", session.show(&value));
    }
    Ok(())
}

fn prompt() -> io::Result<()> {
    let mut session = new_session();
    let mut typed = String::new();
    loop {
        print!("{}", if typed.is_empty() { ">>> " } else { "... " });
        io::stdout().flush()?;
        let start = typed.len();
        if io::stdin().read_line(&mut typed)? == 0 {
            println!();
            return Ok(());
        }
        let gave_up = typed[start..].trim().is_empty();
        let result = session.enter(typed.trim_end(), &mut |text| println!("{text}"));
        match result {
            Err(fault) if fault.kind == Kind::Unfinished && !gave_up => continue,
            Err(fault) => println!("{}", fault.explain(&session.text)),
            Ok(Some(value)) => println!("{}", session.show(&value)),
            Ok(None) => {}
        }
        typed.clear();
    }
}
