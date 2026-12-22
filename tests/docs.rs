//! Every example in the documents, read from the documents and run.

use std::fs;

use raro::session::Session;
use raro::value::Value;

/// Something typed at a prompt, and the lines the document shows after it.
#[derive(Debug)]
struct Example {
    typed: String,
    shown: Vec<String>,
}

fn read(path: &str) -> String {
    fs::read_to_string(path).unwrap_or_else(|error| panic!("can't read {path}: {error}"))
}

fn files_in(directory: &str, extension: &str) -> Vec<String> {
    let entries = fs::read_dir(directory).expect("the directory is in the repo");
    let paths = entries.map(|entry| entry.expect("it is readable").path());
    let wanted = paths.filter(|path| path.extension().is_some_and(|found| found == extension));
    wanted
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

fn code_blocks(markdown: &str) -> Vec<String> {
    let odd_ones = markdown.split("```").skip(1).step_by(2);
    odd_ones
        .map(|block| {
            block
                .split_once('\n')
                .expect("a fence ends its line")
                .1
                .to_string()
        })
        .collect()
}

/// `>>> ` begins an example and `... ` goes on with it. Below come the answers.
fn examples(text: &str) -> Vec<Example> {
    let mut examples: Vec<Example> = Vec::new();
    for line in text.lines() {
        if let Some(typed) = line.strip_prefix(">>>") {
            let typed = typed.trim().to_string();
            examples.push(Example {
                typed,
                shown: Vec::new(),
            });
        } else if let Some(example) = examples.last_mut() {
            if let Some(more) = line.strip_prefix("... ") {
                example.typed.push('\n');
                example.typed.push_str(more);
            } else if !line.trim().is_empty() && !line.starts_with('#') {
                example.shown.push(line.to_string());
            }
        }
    }
    examples
}

/// What the prompt would show: what it prints, then the answer or the fault.
fn enter(session: &mut Session, typed: &str) -> Vec<String> {
    let mut shown = Vec::new();
    match session.enter(typed, &mut |text| shown.push(text.to_string())) {
        Ok(Some(value)) => shown.push(session.show(&value)),
        Ok(None) => {}
        Err(fault) => shown.push(format!("! {}\n{}", fault.message, fault.help)),
    }
    shown
}

fn value_of(text: &str) -> Option<Value> {
    Session::new(1).enter(text, &mut |_| {}).ok().flatten()
}

fn sorted_words(text: &str) -> Vec<&str> {
    let mut words: Vec<&str> = text.split([' ', ',']).collect();
    words.sort();
    words
}

/// `...` stands for anything, and a `!` line for either half of a fault. A set
/// may come in any order, but it has to be the same set, with nothing repeated.
fn matches(expected: &str, actual: &str) -> bool {
    if let Some(expected) = expected.strip_prefix("! ") {
        return actual
            .strip_prefix("! ")
            .is_some_and(|fault| fault.lines().any(|line| line == expected));
    }
    if let Some((start, end)) = expected.split_once("...") {
        return actual.starts_with(start) && actual.ends_with(end);
    }
    expected == actual
        || expected.contains('[')
            && sorted_words(expected) == sorted_words(actual)
            && value_of(expected).is_some_and(|value| Some(value) == value_of(actual))
}

/// Runs the examples as one sitting, and returns how many there were.
fn check(place: &str, examples: &[Example]) -> usize {
    let mut session = Session::new(7);
    for Example { typed, shown } in examples {
        let actual = enter(&mut session, typed);
        let same = actual.len() == shown.len()
            && shown
                .iter()
                .zip(&actual)
                .all(|(expected, actual)| matches(expected, actual));
        assert!(
            same,
            "{place}\n>>> {typed}\nshould show {shown:#?}\nbut shows   {actual:#?}"
        );
    }
    println!("{place}: {} examples", examples.len());
    examples.len()
}

#[test]
fn readme() {
    let mut prompts = code_blocks(&read("README.md"));
    prompts.retain(|block| block.contains(">>>"));
    let prompts = prompts.concat();
    assert!(check("README.md", &examples(&prompts)) >= 17);
}

/// `1 + 2 = 3`, then `+ 3 = 6`: the sums the README opens with.
#[test]
fn readme_opening() {
    let readme = read("README.md");
    let sums = code_blocks(&readme).swap_remove(0);
    let sums = sums.lines().filter_map(|line| line.split_once(" = "));
    let sums: Vec<Example> = sums
        .map(|(typed, answer)| Example {
            typed: typed.into(),
            shown: vec![answer.into()],
        })
        .collect();
    assert_eq!(check("README.md, opening", &sums), 3);
}

#[test]
fn rarotests() {
    let files = files_in("tests", "rarotest");
    assert!(files.len() >= 9);
    for file in files.iter().chain(&["page/lessons.rarotest".to_string()]) {
        assert!(check(file, &examples(&read(file))) > 0);
    }
}

/// Each row's first piece of code, and what it comes to when `n` is 5.
#[test]
fn glossary_table() {
    let answers = [
        ("n fib", "5"),
        ("n - 1", "4"),
        ("n - 1 * 3", "12"),
        ("n > 3 if { 'big' } else { 'small' }", "\"big\""),
        ("{ start: 1, end: 100 } range each { .v print }", "..."),
        ("n * 2 as double", "10"),
        ("[ 1, 2, 3 ] map print", "[ 1, 2, 3 ]"),
        ("my-var", "1"),
    ];
    let glossary = read("glossary.md");
    let rows = glossary
        .lines()
        .filter(|line| line.starts_with("| "))
        .skip(2);
    let code = rows.map(|row| {
        row.split('`')
            .nth(1)
            .expect("each row has code")
            .to_string()
    });
    assert_eq!(code.collect::<Vec<_>>(), answers.map(|(code, _)| code));

    let mut session = Session::new(7);
    let fib = read("examples/fib-rec.raro").replace("fib-rec", "fib");
    enter(&mut session, &format!("{fib}\n5 as n; 1 as my-var;"));
    for (typed, answer) in answers {
        let shown = enter(&mut session, typed);
        assert!(
            matches(answer, shown.last().expect("it has an answer")),
            "{typed}: {shown:?}"
        );
    }
}

/// A comment starting `# =>` says what a block comes to.
#[test]
fn glossary_blocks() {
    let blocks = code_blocks(&read("glossary.md"));
    assert_eq!(blocks.len(), 1);
    for block in blocks {
        let (_, answer) = block
            .split_once("# => ")
            .expect("the block says its answer");
        let shown = enter(&mut Session::new(7), &block);
        assert!(
            shown.len() == 1 && matches(answer.trim(), &shown[0]),
            "{block}: {shown:?}"
        );
    }
}

#[test]
fn example_files() {
    let run = |name: &str, argument: &str| {
        let mut session = Session::new(7);
        enter(&mut session, argument);
        enter(&mut session, &read(&format!("examples/{name}.raro")))
    };
    let collatz = std::iter::successors(Some(27), |n| match n {
        1 => None,
        n if n % 2 == 0 => Some(n / 2),
        n => Some(n * 3 + 1),
    });
    let fizz_buzz = (1..=100).map(|n| match (n % 3, n % 5) {
        (0, 0) => "FizzBuzz".to_string(),
        (0, _) => "Fizz".to_string(),
        (_, 0) => "Buzz".to_string(),
        _ => n.to_string(),
    });
    assert_eq!(run("add-five", "3"), ["8"]);
    assert_eq!(
        run("collatz-step", ""),
        collatz.map(|n| n.to_string()).collect::<Vec<_>>()
    );
    assert_eq!(run("factorial", ""), ["120"]);
    assert_eq!(run("fib-rec", ""), ["55"]);
    assert_eq!(run("fizz-buzz", ""), fizz_buzz.collect::<Vec<_>>());
    assert_eq!(run("kebab-names", ""), ["7", "10"]);
    for (sketch, word) in [("http-server", "import"), ("repl", "loop")] {
        let shown = run(sketch, "").concat();
        assert!(
            shown.starts_with(&format!("! `{word}` is only an idea so far.")),
            "{shown}"
        );
    }
    assert_eq!(
        files_in("examples", "raro").len(),
        8,
        "each example is run above"
    );
}

#[test]
fn sets_come_in_different_orders() {
    let mut session = Session::new(7);
    let orders = (0..20).map(|_| enter(&mut session, "[ 1, 2, 3, 4, 5 ]").concat());
    assert!(orders.collect::<std::collections::BTreeSet<_>>().len() > 5);
}
