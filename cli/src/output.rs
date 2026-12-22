use std::borrow::Cow;
use std::io::{IsTerminal, Write};
use std::sync::OnceLock;
use std::time::Duration;

fn color() -> bool {
    static COLOR: OnceLock<bool> = OnceLock::new();
    *COLOR.get_or_init(|| {
        std::io::stdout().is_terminal()
            && std::env::var_os("NO_COLOR").is_none()
            && !std::env::var("TERM").is_ok_and(|term| term == "dumb")
    })
}

pub fn dim(text: &str) -> Cow<'_, str> {
    if color() {
        Cow::Owned(format!("\x1b[90m{text}\x1b[0m"))
    } else {
        Cow::Borrowed(text)
    }
}

pub fn note(message: &str) {
    eprintln!("{}", dim(message));
}

pub fn line(text: &str) -> std::io::Result<()> {
    writeln!(std::io::stdout(), "{text}")
}

pub fn reader_left(error: &anyhow::Error) -> bool {
    error
        .downcast_ref::<std::io::Error>()
        .is_some_and(|error| error.kind() == std::io::ErrorKind::BrokenPipe)
}

pub fn request(
    id: u64,
    method: &str,
    path: &str,
    status: &str,
    detail: &str,
) -> std::io::Result<()> {
    if status.is_empty() {
        line(&format!("{id:<4} {method:<7} {path} {}", dim(detail)))
    } else {
        line(&format!(
            "{id:<4} {method:<7} {status:<4} {path} {}",
            dim(detail)
        ))
    }
}

pub fn duration(elapsed: Duration) -> String {
    let millis = elapsed.as_millis();
    if millis < 1000 {
        format!("{millis}ms")
    } else {
        format!("{:.1}s", elapsed.as_secs_f64())
    }
}

pub fn size(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}
