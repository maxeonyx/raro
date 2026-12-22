use std::hash::{BuildHasher, RandomState};
use std::io::{self, Write};
use std::process::ExitCode;
use std::{env, fs, process, thread};

use raro::fault::Kind;
use raro::session::Session;

const USAGE: &str = "\
raro              try things out, one line at a time
raro FILE         run a file
raro FILE VALUE   run a file on a value: raro examples/add-five.raro 3";

/// Room for 400 functions waiting on each other, each deep in brackets. The
/// stack a program starts with is too small for that, above all on Windows.
const STACK: usize = 1 << 30;

fn main() -> ExitCode {
    let run = thread::Builder::new().stack_size(STACK).spawn(start);
    match run.map(|running| running.join()) {
        Ok(Ok(code)) => code,
        Ok(Err(_)) => ExitCode::FAILURE, // It has already said why.
        Err(error) => {
            eprintln!("There's no room to run in: {error}");
            ExitCode::FAILURE
        }
    }
}

fn start() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let arguments: Vec<&str> = arguments.iter().map(String::as_str).collect();
    let result = match arguments[..] {
        ["-h" | "--help"] => {
            say(USAGE);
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

fn say(text: &str) {
    match writeln!(io::stdout(), "{text}") {
        Ok(()) => {}
        // Whatever was reading has seen enough, as in `raro FILE | head`.
        Err(error) if error.kind() == io::ErrorKind::BrokenPipe => process::exit(0),
        Err(error) => {
            eprintln!("Can't write the answer: {error}");
            process::exit(1)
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
        let result = session.enter(text, &mut say);
        answer = result.map_err(|fault| fault.explain(&session.text))?;
    }
    if let Some(value) = answer {
        say(&session.show(&value));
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
        let ended = io::stdin().read_line(&mut typed)? == 0;
        if ended {
            say("");
        }
        let gave_up = typed[start..].trim().is_empty();
        let result = session.enter(typed.trim_end(), &mut say);
        match result {
            Err(fault) if fault.kind == Kind::Unfinished && !gave_up => continue,
            Err(fault) => say(&fault.explain(&session.text)),
            Ok(Some(value)) => say(&session.show(&value)),
            Ok(None) => {}
        }
        if ended {
            return Ok(());
        }
        typed.clear();
    }
}
