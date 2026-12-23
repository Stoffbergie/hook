use crate::{api, output};
use anyhow::{bail, Context, Result};
use std::io::Write;
use std::time::{Duration, Instant};

const POLL_INTERVAL: Duration = Duration::from_secs(2);

pub async fn requests(hook: &api::Hook, json: bool) -> Result<()> {
    if json {
        let mut details = api::list_with_bodies(hook).await?;
        details.reverse();
        return Ok(output::line(&serde_json::to_string_pretty(&details)?)?);
    }
    let mut recorded = api::list(hook, 0, 100).await?;
    recorded.reverse();
    if recorded.is_empty() {
        output::note(&format!("{} has not received any requests yet", hook.name));
    }
    for request in recorded {
        let cut = if request.truncated {
            " (first 1 MB kept)"
        } else {
            ""
        };
        let detail = format!("{}{cut} {}", output::size(request.size), request.at);
        output::request(request.id, &request.method, &request.path, "", &detail)?;
    }
    Ok(())
}

pub async fn wait(hook: &api::Hook, path: Option<&str>, timeout: Duration) -> Result<()> {
    let deadline = Instant::now() + timeout;
    let seconds = timeout.as_secs();
    loop {
        let recorded = match api::list(hook, 0, 100).await {
            Err(error) if !api::may_recover(&error) => return Err(error),
            recorded => recorded,
        };
        let first = recorded.iter().flatten().rev().find(|request| {
            let (pathname, _) = request.path.split_once('?').unwrap_or((&request.path, ""));
            path.is_none_or(|wanted| wanted == pathname)
        });
        if let Some(request) = first {
            return Ok(output::line(&request.id.to_string())?);
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            recorded.with_context(|| format!("gave up after {seconds}s"))?;
            let place = path.map(|path| format!(" at {path}")).unwrap_or_default();
            bail!("nothing arrived{place} within {seconds}s");
        }
        tokio::time::sleep(POLL_INTERVAL.min(remaining)).await;
    }
}

pub async fn show(hook: &api::Hook, id: Option<u64>, body: bool, json: bool) -> Result<()> {
    let id = match id {
        Some(id) => id,
        None => api::latest(hook).await?,
    };
    let detail = api::detail(hook, id).await?;
    if detail.truncated {
        output::note(&format!(
            "request {id} was larger than 1 MB; only the first 1 MB was kept"
        ));
    }
    if json {
        return Ok(output::line(&serde_json::to_string_pretty(&detail)?)?);
    }
    let mut stdout = std::io::stdout().lock();
    if !body {
        writeln!(stdout, "{} {}", detail.method, detail.path)?;
        for (name, value) in &detail.headers {
            writeln!(stdout, "{name}: {value}")?;
        }
        writeln!(stdout)?;
    }
    stdout.write_all(&detail.bytes()?)?;
    stdout.flush()?;
    Ok(())
}
