use crate::output;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::PathBuf;

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Config {
    pub token: Option<String>,
    pub hooks: BTreeMap<String, Saved>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Saved {
    pub url: String,
    pub key: String,
}

pub fn load() -> Result<Config> {
    let path = path()?;
    match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .with_context(|| format!("could not read {}", path.display())),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Config::default()),
        Err(error) => Err(error.into()),
    }
}

pub fn update(change: impl FnOnce(&mut Config)) -> Result<Config> {
    let path = path()?;
    std::fs::create_dir_all(path.parent().context("config directory is missing")?)?;
    let lock = std::fs::File::create(path.with_extension("lock"))?;
    lock.lock()?;
    let mut config = load()?;
    change(&mut config);
    save(&config)?;
    Ok(config)
}

fn save(config: &Config) -> Result<()> {
    let path = path()?;
    let partial = path.with_extension("json.part");
    std::fs::write(&partial, serde_json::to_vec_pretty(config)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&partial, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(partial, &path)?;
    Ok(())
}

pub fn token() -> Result<Option<String>> {
    if let Some(token) = env_token() {
        return Ok(Some(token));
    }
    Ok(load()?.token)
}

pub fn env_token() -> Option<String> {
    std::env::var("HOOK_TOKEN")
        .ok()
        .filter(|token| !token.is_empty())
}

pub fn remember(name: &str, url: &str, key: &str) -> Result<()> {
    let saved = Saved {
        url: url.to_string(),
        key: key.to_string(),
    };
    update(|config| {
        config.hooks.insert(name.to_string(), saved);
    })?;
    Ok(())
}

pub fn edit(token: Option<String>) -> Result<()> {
    let config = match token {
        Some(token) => update(|config| {
            config.token = Some(token).filter(|token| !token.is_empty());
        })?,
        None => load()?,
    };
    let shown = match &config.token {
        Some(token) if token.len() > 8 => format!("{}…", &token[..6]),
        Some(_) => "set".to_string(),
        None => "not set".to_string(),
    };
    output::line(&format!("token: {shown}"))?;
    output::line(&format!("config: {}", path()?.display()))?;
    Ok(())
}

fn path() -> Result<PathBuf> {
    Ok(dirs::config_dir()
        .context("could not find a config directory")?
        .join("hook/config.json"))
}
