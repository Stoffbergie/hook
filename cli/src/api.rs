use crate::config;
use anyhow::{bail, Context, Result};
use base64::Engine;
use reqwest::{Client, RequestBuilder, Response, StatusCode};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::sync::OnceLock;
use std::time::Duration;

const DEFAULT_URL: &str = "https://hook.stoff.dev";

#[derive(Deserialize)]
pub struct Created {
    pub name: String,
    pub url: String,
    pub key: String,
    pub watch: String,
}

#[derive(Deserialize)]
pub struct Summary {
    pub id: u64,
    pub at: String,
    pub method: String,
    pub path: String,
    pub size: u64,
    #[serde(default)]
    pub truncated: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    pub id: u64,
    pub at: String,
    pub method: String,
    pub path: String,
    pub size: u64,
    pub headers: std::collections::BTreeMap<String, String>,
    pub truncated: bool,
    pub body: String,
    pub body_encoding: String,
}

impl Detail {
    pub fn bytes(&self) -> Result<Vec<u8>> {
        if self.body_encoding == "base64" {
            return Ok(base64::engine::general_purpose::STANDARD.decode(&self.body)?);
        }
        Ok(self.body.clone().into_bytes())
    }
}

pub struct Hook {
    pub name: String,
    pub credential: String,
}

pub fn base_url() -> Cow<'static, str> {
    match std::env::var("HOOK_URL") {
        Ok(mut url) if !url.is_empty() => {
            url.truncate(url.trim_end_matches('/').len());
            Cow::Owned(url)
        }
        _ => Cow::Borrowed(DEFAULT_URL),
    }
}
pub fn client() -> Result<Client> {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = Client::builder()
        .user_agent(concat!("hook/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(30))
        .pool_idle_timeout(Duration::from_secs(10))
        .build()?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

pub fn socket_url(name: &str) -> String {
    let base = base_url();
    if let Some(rest) = base.strip_prefix("https://") {
        return format!("wss://{rest}/{name}/connect");
    }
    if let Some(rest) = base.strip_prefix("http://") {
        return format!("ws://{rest}/{name}/connect");
    }
    format!("{base}/{name}/connect")
}
pub async fn create(name: Option<&str>, token: Option<&str>) -> Result<Created> {
    let client = client()?;
    let mut url = base_url();
    if let Some(name) = name {
        url = format!("{url}/?name={name}").into();
    }
    let mut request = client
        .post(url.as_ref())
        .header("Accept", "application/json");
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let created: Created = checked(sent(request).await?).await?.json().await?;
    config::remember(&created.name, &created.url, &created.key)?;
    Ok(created)
}

pub async fn list(hook: &Hook, after: u64, limit: usize) -> Result<Vec<Summary>> {
    let request = client()?
        .get(format!(
            "{}/{}/requests?after={after}&limit={limit}",
            base_url(),
            hook.name
        ))
        .bearer_auth(&hook.credential);
    Ok(checked(sent(request).await?).await?.json().await?)
}

pub async fn list_with_bodies(hook: &Hook) -> Result<Vec<Detail>> {
    let request = client()?
        .get(format!("{}/{}/requests?bodies=true", base_url(), hook.name))
        .bearer_auth(&hook.credential);
    Ok(checked(sent(request).await?).await?.json().await?)
}

pub async fn detail(hook: &Hook, id: u64) -> Result<Detail> {
    let request = client()?
        .get(format!("{}/{}/requests/{id}", base_url(), hook.name))
        .bearer_auth(&hook.credential);
    Ok(checked(sent(request).await?).await?.json().await?)
}

pub async fn latest(hook: &Hook) -> Result<u64> {
    match list(hook, 0, 1).await?.first() {
        Some(latest) => Ok(latest.id),
        None => bail!("{} has not received any requests yet", hook.name),
    }
}

pub async fn delete(hook: &Hook) -> Result<bool> {
    let request = client()?
        .delete(format!("{}/{}", base_url(), hook.name))
        .bearer_auth(&hook.credential);
    let response = sent(request).await?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(false);
    }
    checked(response).await?;
    Ok(true)
}

pub fn resolve(input: &str) -> Result<Hook> {
    let (address, fragment) = input.split_once('#').unwrap_or((input, ""));
    let address = address.trim().trim_end_matches('/');
    let name = if let Some(rest) = address.split_once("://").map(|(_, rest)| rest) {
        let host = rest.split('/').next().unwrap_or_default();
        let path_name = rest.split('/').nth(1).unwrap_or_default();
        if path_name.is_empty() {
            host.split('.').next().unwrap_or_default().to_string()
        } else {
            path_name.to_string()
        }
    } else {
        address.to_string()
    };
    if name.is_empty() {
        bail!("give a hook name or URL");
    }
    let mut config = config::load()?;
    let credential = if !fragment.is_empty() {
        fragment.to_string()
    } else if let Some(saved) = config.hooks.remove(&name) {
        saved.key
    } else {
        config::env_token().or(config.token).context(
            "this machine has no key for that hook; use its full watch link ending in #key",
        )?
    };
    Ok(Hook { name, credential })
}

async fn sent(request: RequestBuilder) -> Result<Response> {
    request.send().await.context("could not reach hook")
}

async fn checked(response: Response) -> Result<Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status();
    let message = response.text().await.unwrap_or_default();
    Err(Answered { status, message }.into())
}

pub fn is_temporary(status: StatusCode) -> bool {
    status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
}

pub fn may_recover(error: &anyhow::Error) -> bool {
    match error.downcast_ref::<Answered>() {
        Some(answered) => is_temporary(answered.status),
        None => error.downcast_ref::<reqwest::Error>().is_some(),
    }
}

#[derive(Debug)]
struct Answered {
    status: StatusCode,
    message: String,
}

impl std::fmt::Display for Answered {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{} ({})",
            self.message.trim(),
            self.status.as_u16()
        )
    }
}

impl std::error::Error for Answered {}

#[derive(Debug)]
pub struct Refused(pub u16);

impl std::fmt::Display for Refused {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.0 {
            401 => write!(formatter, "hook refused the key for this hook (401)"),
            404 => write!(formatter, "that hook does not exist or has expired (404)"),
            code => write!(formatter, "hook refused to connect ({code})"),
        }
    }
}

impl std::error::Error for Refused {}
