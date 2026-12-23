use anyhow::{bail, Result};
use clap::{Parser, Subcommand};
use std::io::IsTerminal;
use std::time::Duration;

mod api;
mod config;
mod deliver;
mod inspect;
mod output;
mod watch;

#[derive(Parser)]
#[command(
    name = "hook",
    version,
    about = "Capture, inspect and replay webhooks to localhost.",
    args_conflicts_with_subcommands = true,
    after_help = "Examples:\n  hook                               Get a URL and print requests as they arrive\n  hook --to 3000                     Also send each request to localhost:3000\n  hook new                           Get a URL and exit, for scripts\n  hook requests k3m9xq2a             List what a hook has recorded\n  hook show k3m9xq2a 2 --body        Print the exact body of request 2\n  hook wait k3m9xq2a --path /done    Wait for a request to /done, then print its id\n  hook --name stripe --to 3000       Use a fixed URL like stripe.hook.stoff.dev\n  hook new --name stripe             Get that fixed URL and exit\n  hook replay stripe --to 3000       Send the latest request again\n  hook watch stripe --to 3000        Pick up a hook created earlier\n  hook config --token <token>        Save the owner token needed for fixed names\n\nSet HOOK_URL to use another server and HOOK_TOKEN to pass the token directly."
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,

    #[arg(long, help = "Local port or URL to send each request to as it arrives")]
    to: Option<String>,

    #[arg(short, long, help = "Fixed name for the URL; needs the owner token")]
    name: Option<String>,
}

#[derive(Subcommand)]
enum Command {
    #[command(about = "Print only a new URL on stdout and exit; the hook keeps recording")]
    New {
        #[arg(short, long, help = "Fixed name for the URL; needs the owner token")]
        name: Option<String>,
    },
    #[command(about = "Print requests to an existing hook as they arrive")]
    Watch {
        #[arg(help = "Hook name, URL, or watch link ending in #key")]
        hook: String,
        #[arg(long, help = "Local port or URL to send each request to as it arrives")]
        to: Option<String>,
    },
    #[command(
        about = "List the latest 100 requests a hook recorded, oldest first: id, method, path, size, time"
    )]
    Requests {
        #[arg(help = "Hook name, URL, or watch link ending in #key")]
        hook: String,
        #[arg(
            long,
            help = "Print an array of {id, at, method, path, size, headers, truncated, body, bodyEncoding}; bodyEncoding is utf8, or base64 for binary"
        )]
        json: bool,
    },
    #[command(
        about = "Wait until a hook has a matching request, new or already recorded, and print only its id; exit 1 on timeout"
    )]
    Wait {
        #[arg(help = "Hook name, URL, or watch link ending in #key")]
        hook: String,
        #[arg(
            long,
            help = "Only a request to exactly this path, like /build/finished; any query is ignored"
        )]
        path: Option<String>,
        #[arg(long, default_value_t = 60, help = "Seconds to wait")]
        timeout: u64,
    },
    #[command(about = "Show one recorded request with its headers and body")]
    Show {
        #[arg(help = "Hook name, URL, or watch link ending in #key")]
        hook: String,
        #[arg(help = "Request id from hook requests; defaults to the latest request")]
        id: Option<u64>,
        #[arg(
            long,
            conflicts_with = "json",
            help = "Print only the exact body bytes, for saving to a file"
        )]
        body: bool,
        #[arg(long, help = "Print the same object as hook requests --json")]
        json: bool,
    },
    #[command(about = "Send recorded requests to a local server again")]
    Replay {
        #[arg(help = "Hook name, URL, or watch link ending in #key")]
        hook: String,
        #[arg(help = "Request ids from hook requests, in order; defaults to the latest request")]
        ids: Vec<u64>,
        #[arg(long, help = "Local port or URL to send them to")]
        to: String,
    },
    #[command(about = "List hooks created from this machine", visible_alias = "list")]
    Ls,
    #[command(about = "Delete hooks and everything they recorded")]
    Rm {
        #[arg(
            required = true,
            help = "Hook names, URLs, or watch links ending in #key"
        )]
        hooks: Vec<String>,
    },
    #[command(about = "Show or set the owner token")]
    Config {
        #[arg(long, help = "Owner token that allows fixed names; empty to remove")]
        token: Option<String>,
    },
}

fn main() {
    execute(Cli::parse());
}

#[tokio::main(flavor = "current_thread")]
async fn execute(cli: Cli) {
    if let Err(error) = run(cli).await {
        if output::reader_left(&error) {
            return;
        }
        eprintln!("hook: {error:#}");
        std::process::exit(1);
    }
}

async fn run(cli: Cli) -> Result<()> {
    match cli.command {
        Some(Command::New { name }) => {
            let created = create(name).await?;
            output::line(&created.url)?;
            output::note(&format!(
                "Recording for 7 days. See what arrived: hook requests {}",
                created.name
            ));
            Ok(())
        }
        Some(Command::Watch { hook, to }) => {
            let hook = api::resolve(&hook)?;
            let deliverer = deliverer(to)?;
            let recorded = api::list(&hook, 0, 1).await?;
            let seen = recorded.first().map_or(0, |latest| latest.id);
            output::note(&format!("Watching {}. Stop anytime: Ctrl+C", hook.name));
            if seen > 0 {
                output::note(&format!(
                    "Skipping what arrived before now, up to request {seen}. Read it with hook requests, or send it with hook replay."
                ));
            }
            until_interrupted(watch::run(&hook, deliverer.as_ref(), seen)).await
        }
        Some(Command::Replay { hook, ids, to }) => {
            deliver::replay(&api::resolve(&hook)?, ids, deliver::Target::parse(&to)?).await
        }
        Some(Command::Requests { hook, json }) => {
            inspect::requests(&api::resolve(&hook)?, json).await
        }
        Some(Command::Wait {
            hook,
            path,
            timeout,
        }) => {
            let hook = api::resolve(&hook)?;
            inspect::wait(&hook, path.as_deref(), Duration::from_secs(timeout)).await
        }
        Some(Command::Show {
            hook,
            id,
            body,
            json,
        }) => inspect::show(&api::resolve(&hook)?, id, body, json).await,
        Some(Command::Ls) => {
            for (name, saved) in config::load()?.hooks {
                output::line(&format!("{name:<10} {}", saved.url))?;
            }
            Ok(())
        }
        Some(Command::Rm { hooks }) => {
            for hook in hooks {
                remove(&api::resolve(&hook)?).await?;
            }
            Ok(())
        }
        Some(Command::Config { token }) => config::edit(token),
        None => catch(cli.name, cli.to).await,
    }
}

async fn remove(hook: &api::Hook) -> Result<()> {
    let existed = api::delete(hook).await?;
    config::update(|config| {
        config.hooks.remove(&hook.name);
    })?;
    let outcome = if existed {
        format!("deleted {}", hook.name)
    } else {
        format!("{} was already gone", hook.name)
    };
    output::line(&outcome).ok();
    Ok(())
}

async fn create(name: Option<String>) -> Result<api::Created> {
    let token = config::token()?;
    if name.is_some() && token.is_none() {
        bail!("choosing a name needs the owner token; set it with hook config --token <token>");
    }
    api::create(name.as_deref(), token.as_deref()).await
}

async fn catch(name: Option<String>, to: Option<String>) -> Result<()> {
    let deliverer = deliverer(to)?;
    let created = create(name).await?;
    match &deliverer {
        Some(deliverer) => output::line(&format!("{} → {}", created.url, deliverer.target()))?,
        None => output::line(&created.url)?,
    }
    if std::io::stderr().is_terminal() {
        output::note(&format!(
            "Requests appear below. Watch in a browser: {}",
            created.watch
        ));
    } else {
        output::note("Requests appear below.");
    }
    output::note("Stop anytime: Ctrl+C. The URL keeps catching for 7 days.");
    let hook = api::Hook {
        name: created.name,
        credential: created.key,
    };
    until_interrupted(watch::run(&hook, deliverer.as_ref(), 0)).await
}

fn deliverer(to: Option<String>) -> Result<Option<deliver::Deliverer>> {
    to.map(|to| deliver::Deliverer::new(deliver::Target::parse(&to)?))
        .transpose()
}

async fn until_interrupted(task: impl std::future::Future<Output = Result<()>>) -> Result<()> {
    tokio::select! {
        result = task => result,
        _ = tokio::signal::ctrl_c() => Ok(()),
    }
}
