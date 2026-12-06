const alphabet = "23456789abcdefghjkmnpqrstuvwxyz";
const namePattern = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const reserved = new Set(["www", "mail", "hook", "api", "admin", "smtp", "mx", "ftp"]);

export function randomName(): string {
  let value = "";
  const bytes = new Uint8Array(8);
  while (value.length < 8) {
    for (const byte of crypto.getRandomValues(bytes)) {
      if (byte >= 248) continue;
      value += alphabet[byte % alphabet.length];
      if (value.length === 8) break;
    }
  }
  return value;
}

export function validName(name: string): boolean {
  return namePattern.test(name) && !reserved.has(name);
}

export function hookName(hostname: string, domain: string): string | null {
  const suffix = `.${domain}`;
  let host = hostname;
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host.endsWith(suffix)) return null;
  const name = host.slice(0, -suffix.length);
  return name.includes(".") ? null : name;
}
