//! What `raro` prints, run as anyone would run it.

use std::io::Write;
use std::process::{Command, Output, Stdio};
use std::{env, fs};

fn finish(mut command: Command, typed: &str) -> Output {
    let command = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().expect("it was just built");
    let mut stdin = child.stdin.take().expect("it is piped");
    stdin.write_all(typed.as_bytes()).expect("it reads");
    drop(stdin);
    child.wait_with_output().expect("it ends")
}

/// Runs a file with `program` in it, and returns everything it says.
fn run_file(name: &str, program: &str) -> String {
    let path = env::temp_dir().join(format!("raro-{}-{name}.raro", std::process::id()));
    fs::write(&path, program).expect("the temporary directory takes files");
    let mut command = Command::new(env!("CARGO_BIN_EXE_raro"));
    command.arg(&path);
    let output = finish(command, "");
    fs::remove_file(&path).expect("it was just written");
    String::from_utf8([output.stdout, output.stderr].concat()).expect("it writes UTF-8")
}

/// The line a fault shows, and the arrows under it.
#[test]
fn faults_point_at_the_place() {
    let places = [
        ("1 +", "1 +", "  ^"),
        ("1 +\n\n", "1 +", "  ^"),
        ("1 +  \n  # hm\n", "1 +  ", "  ^"),
        ("5 as\n", "5 as", "  ^^"),
        ("fn\n", "fn", "^^"),
        ("[ 1 ] map\n", "[ 1 ] map", "      ^^^"),
        (
            "true if { 1 } else\n",
            "true if { 1 } else",
            "              ^^^^",
        ),
        ("{ a: 1 }.\n", "{ a: 1 }.", "        ^"),
        ("{ a: 1 } as { a,\n", "{ a: 1 } as { a,", "            ^^^^"),
        ("1 +\n* 2", "* 2", "^"),
        ("\t1 + 'a'", "\t1 + 'a'", "\t  ^^^^^"),
        ("'日本' + 5", "'日本' + 5", "       ^^^"),
        ("'👍🏽' + 5", "'👍🏽' + 5", "     ^^^"),
        ("1 + 2\r\n+ 'a'\r\n", "+ 'a'", "^^^^^"),
    ];
    for (program, line, arrows) in places {
        let shown = run_file("places", program);
        let expected = format!("    {line}\n    {arrows}\n");
        assert!(shown.starts_with(&expected), "{program:?} shows\n{shown}");
    }
}

/// Windows gives a program 1 MiB of stack, where Linux gives 8.
#[cfg(unix)]
#[test]
fn running_away_is_a_fault_and_not_a_crash() {
    let brackets = "(".repeat(50) + "2 deep" + &")".repeat(50);
    let programs = [
        "fn deep { + 1 deep + 1 }; 1 deep".to_string(),
        format!("fn deep {{ {brackets} }}; 1 deep"),
    ];
    for program in programs {
        let mut command = Command::new("sh");
        command.args([
            "-c",
            "ulimit -s 1024; exec \"$0\"",
            env!("CARGO_BIN_EXE_raro"),
        ]);
        let output = finish(command, &program);
        let shown = String::from_utf8_lossy(&output.stdout).into_owned();
        assert!(output.status.success(), "{:?}", output.status);
        assert!(shown.contains("400 functions deep"), "{shown}");
    }
}

#[cfg(unix)]
#[test]
fn a_reader_that_stops_early_is_fine() {
    let mut command = Command::new("sh");
    command.args([
        "-c",
        "\"$0\" examples/fizz-buzz.raro | head -n 1",
        env!("CARGO_BIN_EXE_raro"),
    ]);
    let output = finish(command, "");
    assert_eq!(String::from_utf8_lossy(&output.stdout), "1\n");
    assert_eq!(String::from_utf8_lossy(&output.stderr), "");
}

#[test]
fn text_reads_the_same_from_windows() {
    let program = "\u{feff}'a\r\nb' == 'a\nb'\r\n";
    assert_eq!(run_file("windows", program), "true\n");
}

#[test]
fn the_prompt_says_what_was_missing_when_typing_ends() {
    let output = finish(Command::new(env!("CARGO_BIN_EXE_raro")), "1 +\n");
    let shown = String::from_utf8_lossy(&output.stdout).into_owned();
    assert!(shown.contains("`+` is waiting"), "{shown}");
}
