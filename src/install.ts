export const installScript = `#!/bin/sh
# Installs the latest hook CLI for macOS or Linux.
# HOOK_INSTALL_DIR chooses the folder; the default is ~/.local/bin.
set -eu

fail() {
  echo "hook install: $1" >&2
  exit 1
}

releases="https://github.com/Stoffbergie/hook/releases/latest/download"
folder="\${HOOK_INSTALL_DIR:-$HOME/.local/bin}"

case "$(uname -s) $(uname -m)" in
  "Linux x86_64" | "Linux amd64") target="x86_64-unknown-linux-musl" ;;
  "Linux aarch64" | "Linux arm64") target="aarch64-unknown-linux-gnu" ;;
  "Darwin x86_64") target="x86_64-apple-darwin" ;;
  "Darwin arm64") target="aarch64-apple-darwin" ;;
  *) fail "no build for $(uname -s) $(uname -m)" ;;
esac

archive="hook-$target.tar.gz"
download="$(mktemp -d)"
trap 'rm -rf "$download"' EXIT

curl -fsSL -o "$download/$archive" "$releases/$archive"
curl -fsSL -o "$download/SHA256SUMS" "$releases/SHA256SUMS"

expected="$(awk -v file="./$archive" '$2 == file { print $1 }' "$download/SHA256SUMS")"
if command -v sha256sum >/dev/null 2>&1; then
  actual="$(sha256sum "$download/$archive" | cut -d ' ' -f 1)"
else
  actual="$(shasum -a 256 "$download/$archive" | cut -d ' ' -f 1)"
fi
[ -n "$expected" ] && [ "$actual" = "$expected" ] || fail "checksum mismatch for $archive"

tar -xzf "$download/$archive" -C "$download"
version="$("$download/hook" --version)" || fail "this machine cannot run the $target build"

mkdir -p "$folder"
install -m 755 "$download/hook" "$folder/hook"
echo "Installed $version at $folder/hook"
case ":$PATH:" in
  *":$folder:"*) ;;
  *) echo "$folder is not on your PATH. Run it as $folder/hook, or add the folder to PATH." ;;
esac
`;
