#!/usr/bin/env bash
set -euo pipefail

install_only=false
install_deps=false
skip_install=false
if [[ ${1:-} == "--skip-install" ]]; then
  skip_install=true
  shift
fi
if [[ ${1:-} == "--install-only" ]]; then
  install_only=true
  shift
fi
if [[ ${1:-} == "--with-deps" ]]; then
  install_deps=true
  shift
fi
if $install_only && (($#)); then
  echo "Unexpected arguments to browser installation: $*" >&2
  exit 1
fi

case ${PLAYWRIGHT_BROWSER:-} in
  "") browsers=(chromium firefox webkit) ;;
  chromium|firefox|webkit) browsers=("$PLAYWRIGHT_BROWSER") ;;
  *) echo "Unsupported Playwright browser: $PLAYWRIGHT_BROWSER" >&2; exit 1 ;;
esac

if $skip_install; then
  if [[ -z ${PLAYWRIGHT_BROWSER:-} ]]; then
    echo "Set PLAYWRIGHT_BROWSER when skipping browser installation." >&2
    exit 1
  fi
  exec npx --no-install playwright test "$@"
fi

log=$(mktemp)
trap 'rm -f "$log"' EXIT
for browser in "${browsers[@]}"; do
  echo "Installing Playwright $browser"
  install_args=(install "$browser")
  if $install_deps; then
    install_args=(install --with-deps "$browser")
  fi
  if npx --no-install playwright "${install_args[@]}" 2>&1 | tee "$log"; then
    echo "Selected Playwright browser: $browser"
    if $install_only; then
      if [[ -n ${GITHUB_OUTPUT:-} ]]; then
        echo "browser=$browser" >> "$GITHUB_OUTPUT"
      fi
      exit 0
    fi
    rm -f "$log"
    trap - EXIT
    export PLAYWRIGHT_BROWSER="$browser"
    exec npx --no-install playwright test "$@"
  fi
  if ! grep -Fq "Playwright does not support $browser on" "$log"; then
    echo "Failed to install $browser for a reason other than an unsupported platform." >&2
    exit 1
  fi
  echo "$browser is unsupported; trying the next browser." >&2
done
echo "No supported Playwright browser is available." >&2
exit 1
