#!/usr/bin/env bash
# OpenWaggle installer — downloads the latest release for your platform.
# Usage: curl -fsSL https://openwaggle.ai/install | bash
# openwaggle.ai/install redirects to this file on main:
# https://raw.githubusercontent.com/OpenWaggle/OpenWaggle/main/scripts/install.sh
# Opens the app when it finishes. Pass --no-launch (`bash -s -- --no-launch`) or set
# OPENWAGGLE_NO_LAUNCH=1 to skip that; it is also skipped over SSH, in CI, and without a display.
# Pass --server (`bash -s -- --server`) on Linux to install the standalone Session Host tarball
# and run `openwaggle setup` (supports --yes, --no-service, --skip-providers, --allow-root).
set -euo pipefail

ORIGINAL_ARGS=("$@")
NO_LAUNCH_ARGUMENT=""
SERVER_INSTALL=""
ALLOW_ROOT_ARGUMENT=""
SETUP_YES_ARGUMENT=""
SETUP_NO_SERVICE_ARGUMENT=""
SETUP_SKIP_PROVIDERS_ARGUMENT=""
for installer_argument in "$@"; do
  case "${installer_argument}" in
    --no-launch) NO_LAUNCH_ARGUMENT="1" ;;
    --server) SERVER_INSTALL="1" ;;
    --allow-root) ALLOW_ROOT_ARGUMENT="1" ;;
    --yes|-y) SETUP_YES_ARGUMENT="1" ;;
    --no-service) SETUP_NO_SERVICE_ARGUMENT="1" ;;
    --skip-providers) SETUP_SKIP_PROVIDERS_ARGUMENT="1" ;;
    *) printf '\033[1;31merror:\033[0m Unknown option: %s\n' "${installer_argument}" >&2; exit 1 ;;
  esac
done

DEFAULT_REPO="OpenWaggle/OpenWaggle"
REPO="${OPENWAGGLE_INSTALL_REPO:-${DEFAULT_REPO}}"
RELEASE_TAG="${OPENWAGGLE_RELEASE_TAG:-}"
REQUESTED_CHANNEL="${OPENWAGGLE_CHANNEL:-}"
CHANNEL=""
# Set when a re-run keeps the channel the installed app has saved.
KEEP_INSTALLED_CHANNEL=""
RELEASES_API_URL="${OPENWAGGLE_RELEASES_API_URL:-https://api.github.com/repos/${REPO}/releases}"
RELEASE_API_URL="${OPENWAGGLE_RELEASE_API_URL:-}"
READY_MESSAGE="Ready to waggle"
READY_TYPE_DELAY_SECONDS="0.045"
READY_CURSOR_BLINK_DELAY_SECONDS="0.12"
READY_CURSOR_BLINK_CYCLES=2
MAC_APP_ID="com.openwaggle.app"
APP_QUIT_WAIT_SECONDS=30
QUIT_MAC_APP=""

info()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
error() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }
# Exits with the status of `openwaggle setup`, saying so when it did not finish.
exit_with_setup_status() {
  local status="$1"
  if [ "${status}" -ne 0 ]; then
    printf '\033[1;31merror:\033[0m openwaggle setup did not finish (exit status %s). Fix the problem it reported, then run `openwaggle setup` again.\n' "${status}" >&2
  fi
  exit "${status}"
}

# BEGIN TESTABLE RELEASE RESOLUTION
# GitHub's API and release-asset storage occasionally answer with a transient
# 5xx, and a connection can time out or drop. curl_with_retry tries a request
# again after HTTP 408/429/5xx, or after a timeout, a DNS or connection failure
# or a dropped connection before a 2xx answer began (a redirect may come
# first), with backoff (1s, 2s, 4s, 8s, 16s), up to 5 retries. Any other HTTP
# error, such as 404, any other curl failure (a bad URL, a certificate error)
# and a connection that drops once a 2xx body started fail at once with curl's
# exit code, unless curl writes to a file (-o): a caller reading stdout already
# holds part of the body, while a new attempt starts the file over. The retries are this loop
# rather than curl's --retry: once --retry is set, the curl of macOS 27.3 exits
# 0 for a failure it does not retry, such as HTTP 404 under --fail, which would
# let a 404 pass as a download. A 429's Retry-After header is not read. When
# an interrupt or termination reaches the loop's own shell (Ctrl-C reaches the
# whole process group), the loop removes the header file and exits 130 or 143;
# bash runs the trap once a running curl returns. The caller's traps come back
# when the loop ends.
CURL_RETRY_LIMIT=5

curl_retryable_status() {
  case "$1" in
    408 | 429 | 5[0-9][0-9]) return 0 ;;
    *) return 1 ;;
  esac
}

# Whether a curl failure is worth another attempt. The last status line in the
# dumped headers names the response after any redirects; none means no
# response came. A proxy's "200 Connection established" answer to CONNECT is
# skipped, so a tunnel that drops counts as no response, while a proxy's
# refusal such as 407 stays a status. 22 is an HTTP error under --fail. The
# others are DNS (6), connection (7), timeout (28), TLS connect (35), empty
# reply (52), send or receive failure (55, 56) and an HTTP/2 stream error
# (92), retried unless a 2xx answer had begun. When curl writes to a file
# (writes_file is true), a partial transfer (18) and these codes after a 2xx
# are retried too, since a new attempt truncates the file. writes_file is set
# for an -o, -oFILE or --output argument only; the installer passes no other
# file-writing option.
curl_retryable_failure() {
  local exit_code="$1"
  local headers="$2"
  local writes_file="$3"
  local status
  status="$(sed -n -e '/^HTTP\/[0-9.]* 200 [Cc]onnection [Ee]stablished/d' \
    -e 's/^HTTP\/[0-9.]* \([0-9][0-9][0-9]\).*/\1/p' "${headers}" | tail -n 1)"
  case "${exit_code}" in
    22) curl_retryable_status "${status}" ;;
    18) [ "${writes_file}" = true ] ;;
    6 | 7 | 28 | 35 | 52 | 55 | 56 | 92)
      case "${status}" in
        2[0-9][0-9]) [ "${writes_file}" = true ] ;;
        *) return 0 ;;
      esac
      ;;
    *) return 1 ;;
  esac
}

curl_with_retry() {
  local retries=0
  local delay=1
  local headers
  local exit_code
  local previous_int_trap
  local previous_term_trap
  local temporary_root="${TMPDIR:-/tmp}"
  local writes_file=false
  local argument
  for argument in "$@"; do
    case "${argument}" in
      -o | --output | -o?*) writes_file=true ;;
    esac
  done
  headers="$(mktemp "${temporary_root%/}/openwaggle-curl-headers.XXXXXX")" || return 1
  previous_int_trap="$(trap -p INT)"
  previous_term_trap="$(trap -p TERM)"
  trap 'rm -f "${headers}"; exit 130' INT
  trap 'rm -f "${headers}"; exit 143' TERM
  while true; do
    exit_code=0
    curl --dump-header "${headers}" "$@" || exit_code=$?
    if [ "${exit_code}" -eq 0 ] || [ "${retries}" -ge "${CURL_RETRY_LIMIT}" ] ||
      ! curl_retryable_failure "${exit_code}" "${headers}" "${writes_file}"; then
      rm -f "${headers}"
      trap - INT TERM
      eval "${previous_int_trap}"
      eval "${previous_term_trap}"
      return "${exit_code}"
    fi
    printf '\033[1;33mwarning:\033[0m download failed (curl exit %s); retrying in %ss\n' "${exit_code}" "${delay}" >&2
    sleep "${delay}"
    retries=$((retries + 1))
    delay=$((delay * 2))
  done
}

# Refuses plain HTTP redirects on HTTPS URLs while keeping loopback test URLs working.
curl_release_download() {
  local url="$1"
  shift
  case "${url}" in
    https://*) curl_with_retry --proto '=https' --proto-redir '=https' "$@" "${url}" ;;
    *) curl_with_retry "$@" "${url}" ;;
  esac
}

# Fetches release metadata. A --server install pins an HTTPS URL to HTTPS, redirects included, as
# it does its downloads, so a redirect cannot hand it metadata over plain HTTP.
curl_release_metadata() {
  local url="$1"
  if [ "${SERVER_INSTALL:-}" = "1" ]; then
    curl_release_download "${url}" -fsSL
  else
    curl_with_retry -fsSL "${url}"
  fi
}

extract_release_tags() {
  { printf '%s' "$1" | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' || true; } | \
    sed 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/'
}

release_page_url() {
  local base_url="$1"
  local page="$2"
  case "${base_url}" in
    *\?*) printf '%s&per_page=100&page=%s\n' "${base_url}" "${page}" ;;
    *) printf '%s?per_page=100&page=%s\n' "${base_url}" "${page}" ;;
  esac
}

fetch_release_pages() {
  local base_url="$1"
  local page=1
  local page_json
  local tag_count
  while true; do
    page_json="$(curl_release_metadata "$(release_page_url "${base_url}" "${page}")")" || return 1
    printf '%s\n' "${page_json}"
    tag_count="$(extract_release_tags "${page_json}" | wc -l | tr -d '[:space:]')"
    [ "${tag_count}" -lt 100 ] && return 0
    page=$((page + 1))
  done
}

release_matches_channel() {
  local tag="$1"
  local channel="$2"
  case "${channel}" in
    stable) printf '%s\n' "${tag}" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+$' ;;
    beta) printf '%s\n' "${tag}" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+(-(beta|rc)\.[0-9]+)?$' ;;
    alpha) printf '%s\n' "${tag}" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc)\.[0-9]+)?$' ;;
    *) return 1 ;;
  esac
}

release_tag_is_supported() {
  printf '%s\n' "$1" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc)\.[0-9]+)?$'
}

# Stable once it exists. Before that, Beta: the 1.0.0 line has no Alpha stage and a release
# candidate build follows Beta, so an install during Beta or RC never saves Alpha.
resolve_default_channel() {
  local releases_json="$1"
  local tag
  while IFS= read -r tag; do
    if release_matches_channel "${tag}" stable; then
      printf '%s\n' stable
      return 0
    fi
  done < <(extract_release_tags "${releases_json}")
  printf '%s\n' beta
}

release_is_newer() {
  local candidate="$1"
  local current="$2"
  local pattern='^v?([0-9]+)\.([0-9]+)\.([0-9]+)(-(alpha|beta|rc)\.([0-9]+))?$'
  local candidate_major candidate_minor candidate_patch candidate_channel candidate_sequence
  local current_major current_minor current_patch current_channel current_sequence
  [[ "${candidate}" =~ ${pattern} ]] || return 1
  candidate_major="${BASH_REMATCH[1]}"
  candidate_minor="${BASH_REMATCH[2]}"
  candidate_patch="${BASH_REMATCH[3]}"
  candidate_channel="${BASH_REMATCH[5]:-stable}"
  candidate_sequence="${BASH_REMATCH[6]:-0}"
  [[ "${current}" =~ ${pattern} ]] || return 0
  current_major="${BASH_REMATCH[1]}"
  current_minor="${BASH_REMATCH[2]}"
  current_patch="${BASH_REMATCH[3]}"
  current_channel="${BASH_REMATCH[5]:-stable}"
  current_sequence="${BASH_REMATCH[6]:-0}"

  [ "${candidate_major}" -gt "${current_major}" ] && return 0
  [ "${candidate_major}" -lt "${current_major}" ] && return 1
  [ "${candidate_minor}" -gt "${current_minor}" ] && return 0
  [ "${candidate_minor}" -lt "${current_minor}" ] && return 1
  [ "${candidate_patch}" -gt "${current_patch}" ] && return 0
  [ "${candidate_patch}" -lt "${current_patch}" ] && return 1

  local candidate_rank current_rank
  case "${candidate_channel}" in stable) candidate_rank=3 ;; rc) candidate_rank=2 ;; beta) candidate_rank=1 ;; *) candidate_rank=0 ;; esac
  case "${current_channel}" in stable) current_rank=3 ;; rc) current_rank=2 ;; beta) current_rank=1 ;; *) current_rank=0 ;; esac
  [ "${candidate_rank}" -gt "${current_rank}" ] && return 0
  [ "${candidate_rank}" -lt "${current_rank}" ] && return 1
  [ "${candidate_sequence}" -gt "${current_sequence}" ]
}

resolve_release_tag() {
  local releases_json="$1"
  local channel="$2"
  local tag selected=''
  while IFS= read -r tag; do
    if release_matches_channel "${tag}" "${channel}" && \
      { [ -z "${selected}" ] || release_is_newer "${tag}" "${selected}"; }; then
      selected="${tag}"
    fi
  done < <(extract_release_tags "${releases_json}")
  [ -n "${selected}" ] || return 1
  printf '%s\n' "${selected}"
}

# Releases also publish a `.blockmap` beside each installer for differential updates, and its
# name extends the installer's. Both lookups below therefore match whole names, never substrings.
select_asset_url() {
  local release_json="$1"
  local asset_pattern="$2"
  { printf '%s' "${release_json}" | \
      grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*"' || true; } | \
    sed 's/.*"browser_download_url"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/' | \
    { grep -E "/${asset_pattern}\$" || true; } | head -1
}

# Prints the SHA-256 that `sha256sum`-format SHA256SUMS.txt lists for exactly this file name.
expected_checksum() {
  local checksum_file="$1"
  local file_name="$2"
  awk -v name="${file_name}" '{ entry = $2; sub(/^\*/, "", entry) } entry == name { print $1; exit }' \
    "${checksum_file}"
}
# END TESTABLE RELEASE RESOLUTION

# BEGIN TESTABLE RELEASE VERIFICATION
# ADR 0095: every standalone Host install runs through one ordered list of release checks.
# Each entry is "<since-version>:<check-name>:<function-name>", recording the release version
# the check arrived in. Stronger checks (such as artifact attestation verification) append one
# entry here with nothing else changing. A failed check removes the downloaded artifact and fails
# closed with no override.
RELEASE_CHECKS=(
  "0.0.0:sha256-checksum:verify_release_checksum"
)

release_version_meets_minimum() {
  local target_version="$1"
  local min_version="$2"
  local target_clean="${target_version#v}"
  local min_clean="${min_version#v}"
  [ "${min_clean}" = "0.0.0" ] && return 0
  # Unparseable or empty target versions fail closed by running every configured check.
  release_tag_is_supported "${target_version}" || return 0
  [ "${target_clean}" = "${min_clean}" ] && return 0
  release_is_newer "${target_version}" "${min_version}"
}

# A plain HTTP URL whose host is loopback: the host, an optional numeric port, then the path or the
# end, so neither http://127.0.0.1:80@evil.example/ nor http://localhost.evil.example/ matches.
is_loopback_http_url() {
  local pattern='^http://(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?(/.*)?$'
  [[ "$1" =~ ${pattern} ]]
}

release_url_is_allowed() {
  local url="$1"
  local api_url="${2:-}"
  case "${url}" in
    https://*) return 0 ;;
  esac
  if [ -n "${api_url}" ] && is_loopback_http_url "${api_url}" && is_loopback_http_url "${url}"; then
    return 0
  fi
  return 1
}

compute_sha256() {
  local file_path="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file_path}" | awk '{print $1}'
    return 0
  fi
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${file_path}" | awk '{print $1}'
    return 0
  fi
  return 1
}

verify_release_checksum() {
  local release_json="$1"
  local artifact_path="$2"
  local file_name="$3"
  local api_override="${4:-}"
  local sha_url sha_file expected expected_lower actual actual_lower

  sha_url="$(select_asset_url "${release_json}" 'SHA256SUMS\.txt')"
  if [ -z "${sha_url}" ]; then
    printf 'Release metadata does not include SHA256SUMS.txt; refusing to install an unverified release.\n' >&2
    return 1
  fi
  if ! release_url_is_allowed "${sha_url}" "${api_override}"; then
    printf 'Refusing to fetch SHA256SUMS.txt over an insecure URL: %s\n' "${sha_url}" >&2
    return 1
  fi
  sha_file="$(mktemp "${TMPDIR:-/tmp}/openwaggle-sha256sums.XXXXXX")" || return 1
  if ! curl_release_download "${sha_url}" -fsSL -o "${sha_file}"; then
    rm -f "${sha_file}"
    printf 'Failed to download SHA256SUMS.txt; refusing to install an unverified release.\n' >&2
    return 1
  fi
  expected="$(expected_checksum "${sha_file}" "${file_name}")"
  rm -f "${sha_file}"
  if [ -z "${expected}" ] || ! printf '%s\n' "${expected}" | grep -Eq '^[0-9a-fA-F]{64}$'; then
    printf 'SHA256SUMS.txt does not list a valid SHA-256 checksum for %s; refusing to install an unverified release.\n' "${file_name}" >&2
    return 1
  fi
  if ! actual="$(compute_sha256 "${artifact_path}")" || [ -z "${actual}" ]; then
    printf 'Neither sha256sum nor shasum is available to verify %s; refusing to install.\n' "${file_name}" >&2
    return 1
  fi
  expected_lower="$(printf '%s' "${expected}" | tr '[:upper:]' '[:lower:]')"
  actual_lower="$(printf '%s' "${actual}" | tr '[:upper:]' '[:lower:]')"
  if [ "${expected_lower}" != "${actual_lower}" ]; then
    printf 'Checksum mismatch for %s! Expected %s, got %s. Refusing to install.\n' \
      "${file_name}" "${expected_lower}" "${actual_lower}" >&2
    return 1
  fi
  return 0
}

verify_release_artifact() {
  local release_json="$1"
  local artifact_path="$2"
  local file_name="$3"
  local api_override="${4:-}"
  local target_version="${5:-}"
  local entry min_version check_name check_fn ran_checks=0
  if [ "${#RELEASE_CHECKS[@]}" -eq 0 ]; then
    rm -f "${artifact_path}"
    printf 'No release verification checks are configured; refusing to install.\n' >&2
    return 1
  fi
  for entry in "${RELEASE_CHECKS[@]}"; do
    IFS=':' read -r min_version check_name check_fn <<< "${entry}"
    if [ -z "${min_version}" ] || [ -z "${check_name}" ] || [ -z "${check_fn}" ]; then
      rm -f "${artifact_path}"
      printf 'Malformed release check entry: %s\n' "${entry}" >&2
      return 1
    fi
    if ! release_version_meets_minimum "${target_version}" "${min_version}"; then
      continue
    fi
    ran_checks=$((ran_checks + 1))
    if ! "${check_fn}" "${release_json}" "${artifact_path}" "${file_name}" "${api_override}"; then
      rm -f "${artifact_path}"
      return 1
    fi
  done
  if [ "${ran_checks}" -eq 0 ]; then
    rm -f "${artifact_path}"
    printf 'No release verification checks applied to %s; refusing to install.\n' \
      "${target_version:-unknown}" >&2
    return 1
  fi
  return 0
}
# END TESTABLE RELEASE VERIFICATION

# BEGIN TESTABLE SERVER INSTALL
# Warns about each option that only a --server install reads, when it is passed without --server.
warn_server_only_options() {
  local server="$1" option
  shift
  [ "${server}" = "1" ] && return 0
  for option in "$@"; do
    case "${option}" in
      --yes|-y|--no-service|--skip-providers|--allow-root)
        printf '\033[1;33mwarning:\033[0m %s only applies with --server, so this desktop app install ignores it.\n' "${option}" >&2
        ;;
    esac
  done
}

# The newest release whose CLI has no `openwaggle setup`.
LAST_VERSION_WITHOUT_SETUP="1.0.0-beta.57"

# Whether an installed desktop app's CLI has `openwaggle setup`, from its version. An older or
# unknown version is never asked: one before 1.0.0-beta.1 opens its window for a command it does
# not know, and a later one only fails.
installed_cli_has_setup() {
  local version="$1"
  release_tag_is_supported "${version}" && release_is_newer "${version}" "${LAST_VERSION_WITHOUT_SETUP}"
}

is_valid_linux_username() {
  local username="$1"
  [ "${username}" != "root" ] || return 1
  printf '%s\n' "${username}" | grep -Eq '^[a-z_][a-z0-9_-]{0,31}$'
}

refuse_root_server_install() {
  local uid="$1"
  local allow_root="${2:-}"
  if [ "${uid}" -eq 0 ] && [ "${allow_root}" != "1" ]; then
    printf 'Refusing to install the standalone Session Host as root. Run this as a regular user account (or create one with `useradd -m openwaggle` and run with `sudo -u`), or pass --allow-root to install for root.\n' >&2
    return 1
  fi
  return 0
}

# Offers creating a dedicated Linux user with `useradd` and re-running the installer with
# `sudo -u <user> -H` when run interactively as root without `--allow-root` (ADR 0095).
# Returns 0 to continue in-process, 20 when delegated install succeeded, or non-zero on failure.
handle_root_server_install() {
  local uid="$1"
  local allow_root="${2:-}"
  local non_interactive="${3:-}"
  local script_source="${4:-}"
  shift 4
  local script_args=("$@")

  if [ "${uid}" -ne 0 ] || [ "${allow_root}" = "1" ]; then
    return 0
  fi

  local prompt_in=""
  if [ "${non_interactive}" != "1" ]; then
    if [ -n "${OPENWAGGLE_INSTALL_PROMPT_INPUT:-}" ]; then
      prompt_in="${OPENWAGGLE_INSTALL_PROMPT_INPUT}"
    elif [ -t 0 ]; then
      prompt_in="/dev/stdin"
    elif [ -r /dev/tty ]; then
      prompt_in="/dev/tty"
    fi
  fi

  if [ -z "${prompt_in}" ] || ! command -v useradd >/dev/null 2>&1 || ! command -v sudo >/dev/null 2>&1; then
    refuse_root_server_install "${uid}" "${allow_root}"
    return 1
  fi

  local answer=""
  local target_user=""
  local default_user="openwaggle"
  printf 'Running as root is not recommended for the OpenWaggle Session Host (agent tools run as the installing account).\n' >&2
  {
    printf 'Create a dedicated user account and re-run the installer with sudo -u? [Y/n] ' >&2
    IFS= read -r answer || answer="n"
    case "${answer}" in
      ""|y|Y|yes|YES|Yes) ;;
      *)
        refuse_root_server_install "${uid}" "${allow_root}"
        return 1
        ;;
    esac
    printf 'Username for OpenWaggle [%s]: ' "${default_user}" >&2
    IFS= read -r target_user || target_user=""
  } < "${prompt_in}"

  target_user="${target_user:-${default_user}}"
  if ! is_valid_linux_username "${target_user}"; then
    printf 'Invalid Linux username "%s". Use lowercase letters, digits, "_" or "-", starting with a letter or "_", and not "root".\n' "${target_user}" >&2
    return 1
  fi

  if ! id -u "${target_user}" >/dev/null 2>&1; then
    local user_shell="/bin/sh"
    [ -x /bin/bash ] && user_shell="/bin/bash"
    printf 'Creating user account "%s"…\n' "${target_user}" >&2
    if ! useradd -m -s "${user_shell}" "${target_user}"; then
      printf 'Failed to create user account "%s".\n' "${target_user}" >&2
      return 1
    fi
  else
    printf 'Using existing user account "%s"…\n' "${target_user}" >&2
  fi

  if [ -d "${OPENWAGGLE_SYSTEMD_DIR:-/run/systemd/system}" ] && command -v loginctl >/dev/null 2>&1; then
    printf 'Enabling systemd lingering for "%s"…\n' "${target_user}" >&2
    loginctl enable-linger "${target_user}" >/dev/null 2>&1 || true
  fi

  local reexec_tmp="${OPENWAGGLE_REEXEC_TMPDIR:-/tmp}"
  local temp_reexec=""
  # The installer's own file, also as `bash install.sh`. A piped installer (curl | bash) has an
  # empty BASH_SOURCE, so it downloads itself rather than copy a same-named file from the folder.
  if [ -n "${script_source}" ] && [ -f "${script_source}" ]; then
    temp_reexec="$(mktemp "${reexec_tmp}/openwaggle-install.XXXXXX")" || return 1
    cp "${script_source}" "${temp_reexec}" || { rm -f "${temp_reexec}"; return 1; }
  else
    local install_url="${OPENWAGGLE_INSTALL_SCRIPT_URL:-https://openwaggle.ai/install}"
    if ! release_url_is_allowed "${install_url}" "${OPENWAGGLE_RELEASE_API_URL:-}"; then
      printf 'Refusing to download installer over an insecure URL: %s\n' "${install_url}" >&2
      return 1
    fi
    temp_reexec="$(mktemp "${reexec_tmp}/openwaggle-install.XXXXXX")" || return 1
    if ! curl_release_download "${install_url}" -fsSL -o "${temp_reexec}"; then
      rm -f "${temp_reexec}"
      printf 'Failed to download %s to re-run as %s.\n' "${install_url}" "${target_user}" >&2
      return 1
    fi
  fi
  chmod 644 "${temp_reexec}" || { rm -f "${temp_reexec}"; return 1; }

  local sudo_env=()
  local target_uid=""
  target_uid="$(id -u "${target_user}" 2>/dev/null || true)"
  if [ -n "${target_uid}" ] && [ -d "${OPENWAGGLE_SYSTEMD_DIR:-/run/systemd/system}" ]; then
    sudo_env+=("XDG_RUNTIME_DIR=/run/user/${target_uid}")
    sudo_env+=("DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${target_uid}/bus")
  fi
  local env_name
  for env_name in \
    OPENWAGGLE_INSTALL_REPO \
    OPENWAGGLE_RELEASE_TAG \
    OPENWAGGLE_CHANNEL \
    OPENWAGGLE_RELEASE_API_URL \
    OPENWAGGLE_RELEASES_API_URL \
    OPENWAGGLE_NO_LAUNCH; do
    if [ -n "${!env_name:-}" ]; then
      sudo_env+=("${env_name}=${!env_name}")
    fi
  done

  printf 'Re-running installer as %s…\n' "${target_user}" >&2
  local status=0
  if [ "${#sudo_env[@]}" -gt 0 ]; then
    sudo -u "${target_user}" -H env "${sudo_env[@]}" bash "${temp_reexec}" ${script_args[@]+"${script_args[@]}"} || status=$?
  else
    sudo -u "${target_user}" -H bash "${temp_reexec}" ${script_args[@]+"${script_args[@]}"} || status=$?
  fi
  rm -f "${temp_reexec}"
  if [ "${status}" -ne 0 ]; then
    return "${status}"
  fi
  return 20
}

standalone_host_arch() {
  case "$1" in
    x86_64|amd64) printf '%s\n' "x64" ;;
    arm64|aarch64) printf '%s\n' "arm64" ;;
    *) return 1 ;;
  esac
}

standalone_host_installed_version() {
  local host_dir="$1"
  local metadata_path="${host_dir}/current/app/standalone.json"
  local version=""
  if [ -f "${metadata_path}" ]; then
    version="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "${metadata_path}" | head -1)"
  fi
  if [ -z "${version}" ] && [ -L "${host_dir}/current" ]; then
    version="$(basename "$(readlink "${host_dir}/current")")"
  fi
  printf '%s\n' "${version}"
}

update_symlink_atomically() {
  local target="$1"
  local link_path="$2"
  local link_dir tmp_link
  link_dir="$(dirname "${link_path}")"
  tmp_link="${link_dir}/.current.$$.tmp"
  rm -f "${tmp_link}"
  ln -s "${target}" "${tmp_link}"
  if mv -Tf "${tmp_link}" "${link_path}" 2>/dev/null; then
    return 0
  fi
  rm -f "${tmp_link}"
  ln -sfn "${target}" "${link_path}"
}

# The lock `openwaggle update` takes too (ADR 0095; the rules are written out in
# src/main/adapters/server-cli/standalone-update-lock.ts), so one install or update changes the
# Host root at a time. It is the folder .update.lock.d, made with mkdir, whose `owner` file holds
# pid=, start= (field 22 of /proc/<pid>/stat) and boot= (the boot ID). A lock is stale when its boot
# ID is not this boot's, its process is gone, or its PID now names a process that started at another
# time. Without a readable owner it is being written for 10 seconds, then stale. Tests point
# HOST_LOCK_PROC_ROOT at a simulated /proc.
HOST_UPDATE_LOCK_GRACE_SECONDS=10

host_lock_start_time() {
  local stat
  stat="$(cat "${HOST_LOCK_PROC_ROOT:-/proc}/$1/stat" 2>/dev/null)" || return 0
  stat="${stat##*) }"
  # Field 22 is the 20th after the command name. The fields are numbers and one state letter.
  # shellcheck disable=SC2086
  set -- ${stat}
  printf '%s' "${20:-}"
}

host_lock_boot_id() {
  cat "${HOST_LOCK_PROC_ROOT:-/proc}/sys/kernel/random/boot_id" 2>/dev/null || true
}

host_lock_owner_content() {
  printf 'pid=%s\nstart=%s\nboot=%s' "$$" "$(host_lock_start_time "$$")" "$(host_lock_boot_id)"
}

host_lock_field() {
  { sed -n "s/^$2=//p" "$1" 2>/dev/null || true; } | head -1
}

host_lock_modified() {
  stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || true
}

# Only "No such process" means gone: a process of another account (EPERM) is running.
host_lock_pid_alive() {
  local message
  message="$(LC_ALL=C kill -0 "$1" 2>&1)" && return 0
  case "${message}" in
    *"No such process"*) return 1 ;;
  esac
  return 0
}

# Whether the owner file $1 says its lock is stale. Without one that reads, the lock is stale once
# that file (or, when it cannot be read, the lock folder $2) is older than the grace.
host_lock_is_stale() {
  local owner_file="$1" lock="$2" pid boot now_boot start now_start modified
  pid="$(host_lock_field "${owner_file}" pid)"
  case "${pid}" in
    '' | *[!0-9]* | 0)
      if [ -r "${owner_file}" ]; then
        modified="$(host_lock_modified "${owner_file}")"
      else
        modified="$(host_lock_modified "${lock}")"
      fi
      [ $(( $(date +%s) - ${modified:-0} )) -gt "${HOST_UPDATE_LOCK_GRACE_SECONDS}" ]
      return
      ;;
  esac
  boot="$(host_lock_field "${owner_file}" boot)"
  now_boot="$(host_lock_boot_id)"
  if [ -n "${boot}" ] && [ -n "${now_boot}" ] && [ "${boot}" != "${now_boot}" ]; then
    return 0
  fi
  host_lock_pid_alive "${pid}" || return 0
  start="$(host_lock_field "${owner_file}" start)"
  now_start="$(host_lock_start_time "${pid}")"
  [ -n "${start}" ] && [ -n "${now_start}" ] && [ "${start}" != "${now_start}" ]
}

host_lock_report_busy() {
  local pid who
  pid="$(host_lock_field "$1/owner" pid)"
  who="Another OpenWaggle install or update"
  [ -n "${pid}" ] && who="OpenWaggle process ${pid}"
  printf '%s is installing or updating the Session Host in %s. Run the installer again once it finishes. If nothing is running, remove %s.\n' "${who}" "$(dirname "$1")" "$1" >&2
}

# Claims the stale owner file of lock $1 by renaming it to a name of this run's own, which only one
# run can do, then judges it again. Still stale, it is removed. Live (another run took the lock over
# after this one read it), it is written back with noclobber, which never replaces a file; until
# then the lock has no owner and has just changed, so it reads as being written.
host_lock_claim_stale_owner() {
  local lock="$1" claim
  claim="${lock}/owner.claim-$$-${RANDOM}${RANDOM}"
  mv "${lock}/owner" "${claim}" 2>/dev/null || return 0
  if host_lock_is_stale "${claim}" "${lock}"; then
    rm -f "${claim}"
    return 0
  fi
  ( set -C; umask 077; cat "${claim}" > "${lock}/owner" ) 2>/dev/null || true
  rm -f "${claim}"
  host_lock_report_busy "${lock}"
  return 1
}

# Returns 0 once this shell holds the lock, 2 while another run holds it, 1 when it cannot be made.
acquire_host_update_lock() {
  local host_dir="$1" lock made message attempt
  lock="${host_dir}/.update.lock.d"
  mkdir -p "${host_dir}" || return 1
  for attempt in 1 2 3; do
    made=0
    if message="$(mkdir -m 700 "${lock}" 2>&1)"; then
      made=1
    elif [ ! -d "${lock}" ]; then
      printf 'Could not create %s, the lock that lets one install or update change the Session Host at a time: %s\n' "${lock}" "${message}" >&2
      return 1
    elif ! host_lock_is_stale "${lock}/owner" "${lock}"; then
      host_lock_report_busy "${lock}"
      return 2
    elif ! host_lock_claim_stale_owner "${lock}"; then
      return 2
    fi
    if ( set -C; umask 077; printf '%s\n' "$(host_lock_owner_content)" > "${lock}/owner" ) 2>/dev/null; then
      return 0
    fi
    if [ "${made}" = 1 ]; then
      rm -rf "${lock}"
      printf 'Could not write %s.\n' "${lock}/owner" >&2
      return 1
    fi
    # Another run wrote its owner first, or the lock went away: look again.
  done
  host_lock_report_busy "${lock}"
  return 2
}

release_host_update_lock() {
  local lock="$1/.update.lock.d"
  if [ "$(cat "${lock}/owner" 2>/dev/null || true)" = "$(host_lock_owner_content)" ]; then
    rm -rf "${lock}"
  fi
  return 0
}

# Takes the lock, and releases it (and removes the download) however the installer exits.
take_host_update_lock_until_exit() {
  HOST_UPDATE_LOCK_ROOT="$1"
  acquire_host_update_lock "${HOST_UPDATE_LOCK_ROOT}" || return $?
  trap 'rm -rf "${DOWNLOAD_DIR:-}"; release_host_update_lock "${HOST_UPDATE_LOCK_ROOT}"' EXIT
}

extract_standalone_host_tarball() {
  local tarball_path="$1"
  local host_dir="$2"
  local version_no_v="$3"
  local host_arch="$4"
  local extract_dir expected_root extracted_root destination backup_dir

  mkdir -p "${host_dir}"
  extract_dir="$(mktemp -d "${host_dir}/.extract.XXXXXX")" || return 1
  chmod 700 "${extract_dir}"
  if ! tar -xzf "${tarball_path}" -C "${extract_dir}"; then
    rm -rf "${extract_dir}"
    printf 'Failed to extract %s.\n' "${tarball_path}" >&2
    return 1
  fi
  expected_root="openwaggle-host-${version_no_v}-linux-${host_arch}"
  extracted_root="${extract_dir}/${expected_root}"
  if [ ! -d "${extracted_root}" ]; then
    extracted_root="$(find "${extract_dir}" -mindepth 1 -maxdepth 1 -type d | head -1)"
  fi
  if [ -z "${extracted_root}" ] || [ ! -x "${extracted_root}/bin/openwaggle" ] || \
    [ ! -f "${extracted_root}/app/standalone.json" ]; then
    rm -rf "${extract_dir}"
    printf 'Archive does not contain a valid standalone Session Host layout.\n' >&2
    return 1
  fi
  destination="${host_dir}/${version_no_v}"
  backup_dir=""
  if [ -e "${destination}" ]; then
    backup_dir="${host_dir}/.${version_no_v}.backup.$$"
    rm -rf "${backup_dir}"
    mv "${destination}" "${backup_dir}" || { rm -rf "${extract_dir}"; return 1; }
  fi
  if ! mv "${extracted_root}" "${destination}"; then
    [ -z "${backup_dir}" ] || mv "${backup_dir}" "${destination}" 2>/dev/null || true
    rm -rf "${extract_dir}"
    return 1
  fi
  if ! update_symlink_atomically "${version_no_v}" "${host_dir}/current"; then
    rm -rf "${destination}"
    [ -z "${backup_dir}" ] || mv "${backup_dir}" "${destination}" 2>/dev/null || true
    rm -rf "${extract_dir}"
    return 1
  fi
  [ -z "${backup_dir}" ] || rm -rf "${backup_dir}"
  rm -rf "${extract_dir}"
  # current now names this install, so an interrupted `openwaggle update`'s marker no longer
  # describes it, and the next update must not move back from it.
  rm -f "${host_dir}/.pending-update.json"
  return 0
}
# END TESTABLE SERVER INSTALL

# BEGIN TESTABLE XDG CONFIG HOME
# XDG_CONFIG_HOME when it is an absolute path, else ~/.config. An empty or relative value counts
# as unset, as the XDG Base Directory spec says and as `openwaggle setup` reads it.
xdg_config_home() {
  case "${XDG_CONFIG_HOME:-}" in
    /*) printf '%s\n' "${XDG_CONFIG_HOME}" ;;
    *) printf '%s\n' "${HOME}/.config" ;;
  esac
}

# Where `openwaggle setup` writes the Session Host's systemd user unit.
host_systemd_unit_path() {
  printf '%s/systemd/user/openwaggle-host.service\n' "$(xdg_config_home)"
}
# END TESTABLE XDG CONFIG HOME

# BEGIN TESTABLE UPDATE CHANNEL PREFERENCE
update_channel_intent_path() {
  local config_root
  if [ "${PLATFORM}" = "mac" ]; then
    config_root="${HOME}/Library/Application Support"
  else
    config_root="$(xdg_config_home)"
  fi
  printf '%s/openwaggle/install-update-channel\n' "${config_root}"
}

# A re-run keeps the channel the installed app has saved, so it writes nothing then.
persist_selected_channel() {
  [ -n "${CHANNEL}" ] || return 0
  [ "${KEEP_INSTALLED_CHANNEL:-}" = "1" ] && return 0
  local intent_path intent_directory temporary_path
  intent_path="$(update_channel_intent_path)"
  intent_directory="$(dirname "${intent_path}")"
  mkdir -p "${intent_directory}" || return 1
  temporary_path="$(mktemp "${intent_directory}/.install-update-channel.XXXXXX")" || return 1
  if ! chmod 600 "${temporary_path}"; then
    rm -f "${temporary_path}"
    return 1
  fi
  if ! printf '%s\n' "${CHANNEL}" > "${temporary_path}" || \
    ! mv -f "${temporary_path}" "${intent_path}"; then
    rm -f "${temporary_path}"
    return 1
  fi
}
# END TESTABLE UPDATE CHANNEL PREFERENCE

install_executable_atomically() {
  local source_path="$1"
  local destination_path="$2"
  local destination_directory
  local temporary_path
  destination_directory="$(dirname "${destination_path}")"
  temporary_path="$(mktemp "${destination_directory}/.openwaggle-install.XXXXXX")"
  if ! cp "${source_path}" "${temporary_path}" || ! chmod +x "${temporary_path}"; then
    rm -f "${temporary_path}"
    return 1
  fi
  if command -v sync >/dev/null 2>&1; then
    sync -f "${temporary_path}" 2>/dev/null || true
  fi
  mv -f "${temporary_path}" "${destination_path}"
}

# BEGIN TESTABLE CLI TARGET GUARD
CLI_SHIM_MARKER='# Managed by OpenWaggle. Bundled CLI command.'
LEGACY_CLI_SHIM_MARKER='# Managed by OpenWaggle. Configure from Settings > Agent access.'

has_linux_appimage_magic() {
  local target="$1"
  local elf_magic
  local appimage_magic
  elf_magic="$(LC_ALL=C od -An -tx1 -N4 "${target}" 2>/dev/null | tr -d '[:space:]')"
  appimage_magic="$(LC_ALL=C od -An -tx1 -j8 -N3 "${target}" 2>/dev/null | tr -d '[:space:]')"
  [ "${elf_magic}" = '7f454c46' ] && \
    { [ "${appimage_magic}" = '414901' ] || [ "${appimage_magic}" = '414902' ]; }
}

has_managed_cli_shim_marker() {
  local header
  header="$(LC_ALL=C dd if="$1" bs=512 count=1 2>/dev/null | sed -n '1,2p')" || return 1
  case "${header}" in
    $'#!/bin/sh\n'"${CLI_SHIM_MARKER}" | $'#!/bin/sh\n'"${LEGACY_CLI_SHIM_MARKER}") return 0 ;;
  esac
  return 1
}

cli_target_is_replaceable() {
  local target="$1"
  local platform="$2"
  local legacy_reference="$3"
  local logical_target="${4:-${target}}"

  if [ ! -e "${target}" ] && [ ! -L "${target}" ]; then
    return 0
  fi
  if [ -f "${target}" ] && [ ! -L "${target}" ] && \
    has_managed_cli_shim_marker "${target}"; then
    return 0
  fi
  if [ "${platform}" = "mac" ] && [ -L "${target}" ] && \
    [ "$(readlink "${target}")" = "${legacy_reference}" ]; then
    return 0
  fi
  if [ "${platform}" = "linux" ] && [ -f "${target}" ] && [ ! -L "${target}" ] && \
    [ -x "${target}" ] && has_linux_appimage_magic "${target}" && \
    [ -f "${legacy_reference}" ] && [ ! -L "${legacy_reference}" ] && \
    grep -Fqx -- 'Name=OpenWaggle' "${legacy_reference}" && \
    grep -Fqx -- "Exec=${logical_target} %U" "${legacy_reference}"; then
    return 0
  fi
  return 1
}

restore_preserved_cli_target() {
  local backup_path="$1"
  local install_path="$2"
  local link_target

  if [ -L "${backup_path}" ]; then
    if ! link_target="$(readlink "${backup_path}")"; then
      return 1
    fi
    if ln -s "${link_target}" "${install_path}" 2>/dev/null && \
      rm -f "${backup_path}"; then
      return 0
    fi
  elif [ -f "${backup_path}" ] && ln "${backup_path}" "${install_path}" 2>/dev/null && \
    rm -f "${backup_path}"; then
    return 0
  fi
  return 1
}

install_cli_shim_atomically() {
  local shim_temp_path="$1"
  local install_path="$2"
  local platform="$3"
  local legacy_reference="$4"
  local backup_path=''
  local backup_directory=''

  if ! cli_target_is_replaceable "${install_path}" "${platform}" "${legacy_reference}"; then
    rm -f "${shim_temp_path}"
    return 1
  fi
  if [ -e "${install_path}" ] || [ -L "${install_path}" ]; then
    if ! backup_directory="$(mktemp -d "${install_path}.openwaggle-backup.XXXXXX")"; then
      rm -f "${shim_temp_path}"
      return 1
    fi
    backup_path="${backup_directory}/original"
    if ! mv "${install_path}" "${backup_path}"; then
      rm -f "${shim_temp_path}"
      rmdir "${backup_directory}"
      return 1
    fi
    if ! cli_target_is_replaceable \
      "${backup_path}" "${platform}" "${legacy_reference}" "${install_path}"; then
      rm -f "${shim_temp_path}"
      if restore_preserved_cli_target "${backup_path}" "${install_path}"; then
        rmdir "${backup_directory}"
      else
        printf 'CLI target changed during installation; preserved it at %s\n' \
          "${backup_path}" >&2
      fi
      return 1
    fi
  fi
  if ! ln "${shim_temp_path}" "${install_path}" 2>/dev/null; then
    rm -f "${shim_temp_path}"
    if [ -n "${backup_path}" ] && \
      restore_preserved_cli_target "${backup_path}" "${install_path}"; then
      rmdir "${backup_directory}"
    elif [ -n "${backup_path}" ]; then
      printf 'Preserved the previous OpenWaggle CLI target at %s\n' "${backup_path}" >&2
    fi
    return 1
  fi
  rm -f "${shim_temp_path}"
  if [ -n "${backup_path}" ]; then
    rm -f "${backup_path}"
    rmdir "${backup_directory}"
  fi
}
# END TESTABLE CLI TARGET GUARD

# BEGIN TESTABLE LINUX DESKTOP ENTRY
# The desktop entry also claims Session links (openwaggle://sessions/<id>, ADR 0056): the
# AppImage's own entry, where electron-builder declares the scheme, is never integrated. Making
# OpenWaggle the default handler is best effort; a desktop without xdg-utils still gets the entry.
write_linux_desktop_entry() {
  local desktop_dir="$1"
  local appimage_path="$2"
  mkdir -p "${desktop_dir}"
  cat > "${desktop_dir}/openwaggle.desktop" <<DESKTOP
[Desktop Entry]
Name=OpenWaggle
Comment=Desktop coding agent with multi-model support
Exec=${appimage_path} %U
Terminal=false
Type=Application
Categories=Development;IDE;
MimeType=x-scheme-handler/openwaggle;
DESKTOP
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${desktop_dir}" >/dev/null 2>&1 || true
  fi
  if command -v xdg-mime >/dev/null 2>&1; then
    xdg-mime default openwaggle.desktop x-scheme-handler/openwaggle >/dev/null 2>&1 || true
  fi
}
# END TESTABLE LINUX DESKTOP ENTRY

# BEGIN TESTABLE LAUNCH POLICY
# Prints why the installer must not open the app, or nothing when it may.
launch_skip_reason() {
  local platform="$1"
  if [ "${NO_LAUNCH_ARGUMENT:-}" = "1" ] || [ "${OPENWAGGLE_NO_LAUNCH:-}" = "1" ]; then
    printf '%s\n' "launch was disabled"
  elif [ -n "${CI:-}" ]; then
    printf '%s\n' "running in CI"
  elif [ -n "${SSH_CONNECTION:-}" ] || [ -n "${SSH_TTY:-}" ]; then
    printf '%s\n' "running over SSH"
  elif [ "${platform}" = "linux" ] && [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
    printf '%s\n' "no graphical session is available"
  fi
}
# END TESTABLE LAUNCH POLICY

# BEGIN TESTABLE MAC APP QUIT
# The desktop window process is the app's only Foreground process. The detached Session Host and
# CLI invocations share its bundle id but register as UIElement, so they are never matched here.
# Only the app at the bundle path being replaced counts: an install into
# OPENWAGGLE_APPLICATIONS_DIR leaves an OpenWaggle running from anywhere else open. Both paths are
# compared physically, so a symlinked directory (/var is /private/var) still matches.
running_mac_gui_pids() {
  local bundle_path="$1" asn record pid type running_path physical_path
  for asn in $(lsappinfo find "bundleid=${MAC_APP_ID}" 2>/dev/null); do
    record="$(lsappinfo info -only pid,applicationtype,bundlepath "${asn}" 2>/dev/null)" || continue
    pid="$(printf '%s\n' "${record}" | sed -n 's/^"pid"=\([0-9][0-9]*\)$/\1/p')"
    type="$(printf '%s\n' "${record}" | sed -n 's/^"ApplicationType"="\(.*\)"$/\1/p')"
    running_path="$(printf '%s\n' "${record}" | sed -n 's/^"LSBundlePath"="\(.*\)"$/\1/p')"
    [ -n "${pid}" ] && [ "${type}" = "Foreground" ] && [ -n "${running_path}" ] || continue
    physical_path="$(cd "${running_path}" 2>/dev/null && pwd -P)" || physical_path="${running_path}"
    [ "${physical_path}" = "${bundle_path}" ] && printf '%s\n' "${pid}"
  done
  return 0
}

# Quit the running desktop app through Electron's normal quit path (SIGTERM emits before-quit), so
# it saves state before its bundle is replaced. Its Session Host keeps running; the installer stops
# it next, after asking about active agent runs.
quit_running_mac_app() {
  local bundle_path="$1" pids pid waited
  pids="$(running_mac_gui_pids "${bundle_path}")"
  [ -n "${pids}" ] || return 0
  QUIT_MAC_APP="1"
  info "Quitting the running OpenWaggle…"
  for pid in ${pids}; do kill -TERM "${pid}" 2>/dev/null || true; done
  for ((waited = 0; waited < APP_QUIT_WAIT_SECONDS; waited++)); do
    [ -n "$(running_mac_gui_pids "${bundle_path}")" ] || return 0
    sleep 1
  done
  error "OpenWaggle is still running. Quit it, then run the installer again."
}
# END TESTABLE MAC APP QUIT

# BEGIN TESTABLE SESSION HOST STOP
HOST_STOP_FALLBACK_TIMEOUT_MS=20000

# Runs the installed CLI without letting it read stdin: under `curl … | bash` that is the rest of
# this script. Questions go to the terminal. The AppImage writes noise to stdout, so its CLI output
# uses a separate descriptor, as the `openwaggle` shim does.
run_installed_cli() {
  local platform="$1" executable="$2"
  shift 2
  if [ "${platform}" = "linux" ]; then
    env OPENWAGGLE_CLI_OUTPUT_FD=3 "${executable}" "$@" 3>&1 1>/dev/null </dev/null
  else
    "${executable}" "$@" </dev/null
  fi
}

# The version of an installed AppImage, from the desktop entry electron-builder puts inside it.
# Extracting one file runs nothing from the app.
appimage_version() {
  local appimage="$1" scratch
  [ -x "${appimage}" ] || return 0
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/openwaggle-appimage.XXXXXX")" || return 0
  (cd "${scratch}" && "${appimage}" --appimage-extract '*.desktop' >/dev/null 2>&1 </dev/null) || true
  sed -n 's/^X-AppImage-Version=//p' "${scratch}"/squashfs-root/*.desktop 2>/dev/null | head -1
  rm -rf "${scratch}"
}

# Prints the help of the installed `host` command, or nothing when the version predates it or is
# unknown. A version before 1.0.0-beta.1 has no `host` command and opens its window for any
# command it does not know, so it is never run.
installed_host_help() {
  local platform="$1" executable="$2" version="$3"
  case "${version}" in
    ''|0.*) return 0 ;;
  esac
  run_installed_cli "${platform}" "${executable}" host --help 2>/dev/null || true
}

# Stops the installed version's Session Host before its app is replaced, as Restart to update does
# (ADR 0047). If agent runs are active the CLI asks whether to wait for them, stop them, or cancel.
# Prints the outcome state, or nothing when it is unknown. An older CLI without `host stop --update`
# gets a plain stop, which waits up to 20 seconds for active work instead of asking.
session_host_update_stop_state() {
  local platform="$1" executable="$2" version="$3" help output
  [ -x "${executable}" ] || { printf '%s\n' "not-installed"; return 0; }
  help="$(installed_host_help "${platform}" "${executable}" "${version}")"
  case "${help}" in
    *--update*)
      output="$(run_installed_cli "${platform}" "${executable}" host stop --update --json || true)"
      ;;
    *"host stop"*)
      output="$(run_installed_cli "${platform}" "${executable}" host stop --wait \
        --timeout-ms "${HOST_STOP_FALLBACK_TIMEOUT_MS}" --json || true)"
      ;;
    *) printf '%s\n' "unsupported"; return 0 ;;
  esac
  printf '%s\n' "${output}" | sed -n 's/.*"state": *"\([a-z-]*\)".*/\1/p' | head -1
}

# Leaves the installed app as it was: the mounted image detached, the window reopened if the
# installer quit it.
restore_installed_app() {
  if [ -n "${MOUNT_POINT:-}" ]; then hdiutil detach "${MOUNT_POINT}" -quiet 2>/dev/null || true; fi
  rm -f "${DOWNLOAD_PATH:-}"
  # Reopened even with --no-launch: the installer quit it, so this puts it back as it was.
  if [ "${QUIT_MAC_APP:-}" = "1" ]; then open "${INSTALLED_APP_PATH}" 2>/dev/null || true; fi
}

stop_session_host_for_update() {
  local state
  info "Stopping the OpenWaggle Session Host…"
  # Ctrl-C while it waits for agent runs cancels the update, not the installed app.
  trap 'restore_installed_app; error "Update cancelled. OpenWaggle was not updated."' INT TERM
  state="$(session_host_update_stop_state "${PLATFORM}" "$1" "$2")"
  trap - INT TERM
  case "${state}" in
    stopped|not-running|not-installed) ;;
    cancelled)
      restore_installed_app
      error "Update cancelled. OpenWaggle was not updated."
      ;;
    desktop-open)
      if [ "${PLATFORM}" = "mac" ]; then
        restore_installed_app
        # The installer quits only the app it replaces, but every installed copy shares one Host.
        [ "${QUIT_MAC_APP:-}" = "1" ] || \
          error "OpenWaggle is open and uses the Session Host this install must stop. Quit it, then run the installer again."
        error "OpenWaggle was opened again while the installer waited, or another copy of it is open. Quit it, then run the installer again."
      fi
      info "OpenWaggle is open, so it keeps its Session Host. Quit it, then run \`openwaggle host stop --update\`."
      ;;
    replaced)
      # macOS would replace the bundle under a running Host; an AppImage is replaced as one file.
      if [ "${PLATFORM}" = "mac" ]; then
        restore_installed_app
        error "Another OpenWaggle process, such as \`openwaggle mcp serve\`, keeps starting a Session Host. Close it, then run the installer again."
      fi
      info "Another OpenWaggle process keeps a Session Host running. Close it, then run \`openwaggle host stop --update\`."
      ;;
    timed-out) info "The Session Host is still stopping. Restart OpenWaggle once its work ends." ;;
    unsupported) info "This OpenWaggle version cannot stop its Session Host. Run \`openwaggle host stop --update\` after the install." ;;
    *) info "Could not stop the Session Host. Run \`openwaggle host stop --wait\` before you reopen OpenWaggle." ;;
  esac
}
# END TESTABLE SESSION HOST STOP

# BEGIN TESTABLE DOWNGRADE GUARD
# The exit status of a refused downgrade, the status `openwaggle update --version` uses for it.
DOWNGRADE_REFUSED_EXIT_CODE=2
MAC_APP_BUNDLE_NAME="OpenWaggle.app"

# The version of the macOS app at a bundle path, or nothing when none is installed there.
# PlistBuddy reports a missing file on stdout, so it is only asked about a file that exists.
mac_app_version() {
  [ -f "$1/Contents/Info.plist" ] || return 0
  /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$1/Contents/Info.plist" \
    2>/dev/null || true
}

# The newer of two versions, either of which may be empty or unknown. On Linux the downgrade guard
# compares with the newer of the version file a previous install wrote beside the AppImage and the
# AppImage's own desktop entry: an update from the app or from `openwaggle update` replaces the
# AppImage in place and leaves the file behind, and an AppImage from before the file has only its
# desktop entry.
newer_release_version() {
  local first="$1" second="$2"
  if [ -n "${first}" ] && { [ -z "${second}" ] || release_is_newer "${first}" "${second}"; }; then
    printf '%s\n' "${first}"
  else
    printf '%s\n' "${second}"
  fi
}

# Prints why the target must not replace the installed version, or nothing when it may. Downgrades
# are unsupported (docs/release-and-versioning.md): the older Session Host refuses a database a
# newer one has migrated, so the app would not open. The installed version reinstalls, and an
# unknown installed version, such as a build from before the version file, installs as before.
downgrade_refusal() {
  local installed="${1#v}" target="$2"
  release_tag_is_supported "${installed}" || return 0
  if ! release_tag_is_supported "${target}"; then
    printf '%s\n' "OpenWaggle cannot compare ${target} with the installed version ${installed}, so it does not install it."
  elif release_is_newer "${installed}" "${target}"; then
    printf '%s\n' "OpenWaggle ${target} is older than the installed ${installed}. Downgrades are unsupported: an older version may not open the data this version has already migrated."
  fi
}

# Exits before anything is quit, stopped or replaced when the target would be a downgrade. A third
# argument, when given, says how to pick another release.
refuse_downgrade() {
  local refusal
  refusal="$(downgrade_refusal "$1" "$2")"
  [ -n "${refusal}" ] || return 0
  restore_installed_app
  printf '\033[1;31merror:\033[0m %s OpenWaggle was not changed.%s\n' "${refusal}" "${3:+ $3}" >&2
  exit "${DOWNGRADE_REFUSED_EXIT_CODE}"
}
# END TESTABLE DOWNGRADE GUARD

# BEGIN TESTABLE INSTALLED UPDATE CHANNEL
# The newest release without `openwaggle update --check --json`, which reports the saved channel.
LAST_VERSION_WITHOUT_CHANNEL_CHECK="1.0.0-beta.37"
# The check may start the installed version's Session Host and asks GitHub for releases.
INSTALLED_CHANNEL_READ_TIMEOUT_SECONDS=60
# How long a stopped check may take to quit before it is killed.
CHANNEL_READ_STOP_GRACE_SECONDS=3

# Whether the installed app can report its saved channel: it exists and is newer than the last
# version without `update --check --json`. Older and unknown versions are never run.
installed_reports_update_channel() {
  local executable="$1" version="$2"
  [ -x "${executable}" ] && release_tag_is_supported "${version}" && \
    release_is_newer "${version}" "${LAST_VERSION_WITHOUT_CHANNEL_CHECK}"
}

# Stops a channel read that is still running: a normal quit first, then a kill.
stop_channel_read() {
  local pid="$1" waited
  kill -TERM "${pid}" 2>/dev/null || return 0
  for ((waited = 0; waited < CHANNEL_READ_STOP_GRACE_SECONDS; waited++)); do
    kill -0 "${pid}" 2>/dev/null || return 0
    sleep 1
  done
  kill -KILL "${pid}" 2>/dev/null || true
}

# Sets INSTALLED_CHANNEL to the update channel the installed app has saved, or to nothing when it
# cannot tell: nothing is installed, the version of its executable is unknown or too old to report
# it, or the Session Host cannot read it in time. `--check` only reads, so asking never changes the
# channel. The saved channel is in the response, or in the error envelope when only the release
# check failed. The output goes to a file, not a pipe, so a CLI that is still running at the
# deadline cannot keep the installer waiting. It runs in the installer's own shell, not in a
# command substitution, so its traps see every signal the installer gets.
installed_update_channel() {
  local platform="$1" executable="$2" version="$3" output pid waited finished=""
  INSTALLED_CHANNEL=""
  installed_reports_update_channel "${executable}" "${version}" || return 0
  output="$(mktemp "${TMPDIR:-/tmp}/openwaggle-channel.XXXXXX")" || return 0
  info "Reading the update channel of the installed OpenWaggle…"
  # As run_installed_cli: stdin closed, and the AppImage's CLI output on descriptor 3.
  if [ "${platform}" = "linux" ]; then
    env OPENWAGGLE_CLI_OUTPUT_FD=3 "${executable}" update --check --json \
      3>"${output}" 1>/dev/null 2>&3 </dev/null &
  else
    "${executable}" update --check --json >"${output}" 2>&1 </dev/null &
  fi
  pid=$!
  # A background command ignores Ctrl-C, so the installer stops it and removes its file itself.
  trap 'stop_channel_read "${pid}"; rm -f "${output}"; exit 130' INT
  trap 'stop_channel_read "${pid}"; rm -f "${output}"; exit 143' TERM
  for ((waited = 0; waited < INSTALLED_CHANNEL_READ_TIMEOUT_SECONDS; waited++)); do
    if ! kill -0 "${pid}" 2>/dev/null; then finished="1"; break; fi
    sleep 1
  done
  # Only a CLI that is still ours: once it exited, its pid may belong to another process.
  [ -n "${finished}" ] || stop_channel_read "${pid}"
  wait "${pid}" 2>/dev/null || true
  trap - INT TERM
  INSTALLED_CHANNEL="$(sed -En 's/.*"savedChannel":[[:space:]]*"(stable|beta|alpha)".*/\1/p' \
    "${output}" | head -1)"
  rm -f "${output}"
}
# END TESTABLE INSTALLED UPDATE CHANNEL

launch_installed_app() {
  local skip_reason
  skip_reason="$(launch_skip_reason "${PLATFORM}")"
  if [ -n "${skip_reason}" ]; then
    info "Not opening OpenWaggle (${skip_reason}). Run \`openwaggle\` or open the app to start it."
    return
  fi
  info "Opening OpenWaggle…"
  if [ "${PLATFORM}" = "mac" ]; then
    open "${INSTALLED_APP_PATH}" || info "Could not open OpenWaggle; open it from Applications."
  else
    if command -v setsid >/dev/null 2>&1; then
      setsid "${APPIMAGE_PATH}" >/dev/null 2>&1 < /dev/null &
    else
      nohup "${APPIMAGE_PATH}" >/dev/null 2>&1 < /dev/null &
    fi
    info "If OpenWaggle was already open, quit it, run \`openwaggle host stop --update\`, then open it to use ${VERSION}."
  fi
}

animate_ready() {
  if [ ! -t 1 ]; then
    info "${READY_MESSAGE}"
    return
  fi

  local message_length
  message_length="${#READY_MESSAGE}"
  local index

  printf '\033[1;34m==>\033[0m '
  for ((index = 1; index <= message_length; index++)); do
    printf '\r\033[1;34m==>\033[0m \033[1;33m%s▌\033[0m' "${READY_MESSAGE:0:index}"
    sleep "${READY_TYPE_DELAY_SECONDS}"
  done

  for ((index = 0; index < READY_CURSOR_BLINK_CYCLES; index++)); do
    printf '\r\033[1;34m==>\033[0m \033[1;33m%s \033[0m' "${READY_MESSAGE}"
    sleep "${READY_CURSOR_BLINK_DELAY_SECONDS}"
    printf '\r\033[1;34m==>\033[0m \033[1;33m%s▌\033[0m' "${READY_MESSAGE}"
    sleep "${READY_CURSOR_BLINK_DELAY_SECONDS}"
  done

  printf '\r\033[1;34m==>\033[0m \033[1;33m%s ✨\033[0m\n' "${READY_MESSAGE}"
}

# --- Detect OS and architecture ---
OS="$(uname -s)"
ARCH="$(uname -m)"

case "${OS}" in
  Darwin) PLATFORM="mac" ;;
  Linux)  PLATFORM="linux" ;;
  *)      error "Unsupported OS: ${OS}" ;;
esac

case "${ARCH}" in
  x86_64|amd64)
    if [ "${PLATFORM}" = "linux" ]; then
      ARCH_LABEL="x86_64"
    else
      ARCH_LABEL="x64"
    fi
    ;;
  arm64|aarch64) ARCH_LABEL="arm64" ;;
  *)             error "Unsupported architecture: ${ARCH}" ;;
esac

# --- Find the installed app ---
# INSTALLED_VERSION is what the downgrade guard compares with. INSTALLED_CLI_VERSION is the version
# of the executable itself, which decides whether it may be run.
warn_server_only_options "${SERVER_INSTALL}" ${ORIGINAL_ARGS[@]+"${ORIGINAL_ARGS[@]}"}
SETUP_ARGS=()
[ "${SETUP_YES_ARGUMENT}" = "1" ] && SETUP_ARGS+=("--yes")
[ "${SETUP_NO_SERVICE_ARGUMENT}" = "1" ] && SETUP_ARGS+=("--no-service")
[ "${SETUP_SKIP_PROVIDERS_ARGUMENT}" = "1" ] && SETUP_ARGS+=("--skip-providers")

if [ "${SERVER_INSTALL}" = "1" ]; then
  [ "${PLATFORM}" = "linux" ] || error "The standalone Session Host (--server) is only supported on Linux."
  ROOT_INSTALL_STATUS=0
  handle_root_server_install "$(id -u)" "${ALLOW_ROOT_ARGUMENT}" "${SETUP_YES_ARGUMENT}" "${BASH_SOURCE[0]:-}" \
    ${ORIGINAL_ARGS[@]+"${ORIGINAL_ARGS[@]}"} || ROOT_INSTALL_STATUS=$?
  if [ "${ROOT_INSTALL_STATUS}" -eq 20 ]; then
    exit 0
  elif [ "${ROOT_INSTALL_STATUS}" -ne 0 ]; then
    exit "${ROOT_INSTALL_STATUS}"
  fi
  HOST_ARCH="$(standalone_host_arch "${ARCH}")" || \
    error "Unsupported architecture for standalone Linux Session Host: ${ARCH}"
  if [ "${HOST_ARCH}" = "arm64" ]; then
    info "Linux ARM64 is a preview build of the standalone Session Host."
  fi
  APP_DIR="${HOME}/.local/lib/openwaggle"
  HOST_DIR="${APP_DIR}/host"
  APPIMAGE_PATH="${APP_DIR}/OpenWaggle.AppImage"
  # ADR 0095: one Host per account — when the desktop app is installed, install no tarball and
  # point the boot service at the desktop app's Host via `openwaggle setup`.
  if [ -x "${APPIMAGE_PATH}" ]; then
    info "OpenWaggle desktop app is already installed at ${APPIMAGE_PATH}; installing no tarball so this account runs one Session Host."
    RECORDED_APPIMAGE_VERSION="$(cat "${APP_DIR}/version" 2>/dev/null || true)"
    APPIMAGE_CLI_VERSION="$(appimage_version "${APPIMAGE_PATH}")"
    APPIMAGE_CLI_VERSION="${APPIMAGE_CLI_VERSION:-${RECORDED_APPIMAGE_VERSION}}"
    installed_cli_has_setup "${APPIMAGE_CLI_VERSION}" || \
      error "The OpenWaggle desktop app at ${APPIMAGE_PATH} (version ${APPIMAGE_CLI_VERSION:-unknown}) is too old to set up the Session Host service. Update the desktop app with \`curl -fsSL https://openwaggle.ai/install | bash\` (without --server), then run \`openwaggle setup\`."
    SETUP_STATUS=0
    run_installed_cli "linux" "${APPIMAGE_PATH}" setup ${SETUP_ARGS[@]+"${SETUP_ARGS[@]}"} || SETUP_STATUS=$?
    exit_with_setup_status "${SETUP_STATUS}"
  fi
  INSTALLED_EXECUTABLE=""
  INSTALLED_VERSION="$(standalone_host_installed_version "${HOST_DIR}")"
  INSTALLED_CLI_VERSION=""
elif [ "${PLATFORM}" = "mac" ]; then
  APPLICATIONS_DIR="${OPENWAGGLE_APPLICATIONS_DIR:-/Applications}"
  INSTALLED_EXECUTABLE="${APPLICATIONS_DIR}/${MAC_APP_BUNDLE_NAME}/Contents/MacOS/OpenWaggle"
  INSTALLED_VERSION="$(mac_app_version "${APPLICATIONS_DIR}/${MAC_APP_BUNDLE_NAME}")"
  INSTALLED_CLI_VERSION="${INSTALLED_VERSION}"
else
  APP_DIR="${HOME}/.local/lib/openwaggle"
  INSTALLED_EXECUTABLE="${APP_DIR}/OpenWaggle.AppImage"
  RECORDED_APPIMAGE_VERSION="$(cat "${APP_DIR}/version" 2>/dev/null || true)"
  EMBEDDED_APPIMAGE_VERSION="$(appimage_version "${INSTALLED_EXECUTABLE}")"
  INSTALLED_VERSION="$(newer_release_version \
    "${EMBEDDED_APPIMAGE_VERSION}" "${RECORDED_APPIMAGE_VERSION}")"
  INSTALLED_CLI_VERSION="${EMBEDDED_APPIMAGE_VERSION:-${RECORDED_APPIMAGE_VERSION}}"
fi
# Set when the target comes from a channel, to say how to pick another one if it is a downgrade.
DOWNGRADE_HINT=""

# --- Resolve and fetch release info ---
if [ -n "${RELEASE_API_URL}" ]; then
  info "Fetching release metadata…"
  RELEASE_JSON="$(curl_release_metadata "${RELEASE_API_URL}")" || error "Failed to fetch release info. Is the repo public?"
elif [ -n "${RELEASE_TAG}" ]; then
  case "${RELEASE_TAG}" in
    v*) ;;
    *) RELEASE_TAG="v${RELEASE_TAG}" ;;
  esac
  release_tag_is_supported "${RELEASE_TAG}" || error "Invalid release version: ${RELEASE_TAG}"
  info "Fetching release metadata…"
  RELEASE_JSON="$(curl_release_metadata "https://api.github.com/repos/${REPO}/releases/tags/${RELEASE_TAG}")" || \
    error "Failed to fetch release ${RELEASE_TAG}."
else
  case "${REQUESTED_CHANNEL}" in
    ''|stable|beta|alpha) ;;
    *) error "Invalid channel '${REQUESTED_CHANNEL}'. Use stable, beta, or alpha." ;;
  esac
  # Only OPENWAGGLE_CHANNEL changes the channel, as `openwaggle update --channel` does. Without it a
  # re-run keeps the installed app's channel, and a first install saves the default.
  CHANNEL="${REQUESTED_CHANNEL}"
  DEFAULT_CHANNEL_REASON=""
  if [ -z "${CHANNEL}" ]; then
    # Asks only an installed version that can answer, so a first install asks nothing.
    installed_update_channel "${PLATFORM}" "${INSTALLED_EXECUTABLE}" "${INSTALLED_CLI_VERSION}"
    CHANNEL="${INSTALLED_CHANNEL}"
    if [ -n "${CHANNEL}" ]; then
      KEEP_INSTALLED_CHANNEL="1"
    elif installed_reports_update_channel "${INSTALLED_EXECUTABLE}" "${INSTALLED_CLI_VERSION}"; then
      DEFAULT_CHANNEL_REASON="Could not read the update channel of the installed OpenWaggle"
    elif [ -x "${INSTALLED_EXECUTABLE}" ] && [ -n "${INSTALLED_CLI_VERSION}" ]; then
      DEFAULT_CHANNEL_REASON="OpenWaggle ${INSTALLED_CLI_VERSION} cannot report its update channel"
    elif [ -x "${INSTALLED_EXECUTABLE}" ]; then
      DEFAULT_CHANNEL_REASON="OpenWaggle is installed, but its version is unknown"
    fi
  fi
  info "Fetching release metadata…"
  RELEASES_JSON="$(fetch_release_pages "${RELEASES_API_URL}")" || \
    error "Failed to list releases. Is the repo public?"
  [ -n "${CHANNEL}" ] || CHANNEL="$(resolve_default_channel "${RELEASES_JSON}")"
  if ! RELEASE_TAG="$(resolve_release_tag "${RELEASES_JSON}" "${CHANNEL}")"; then
    # As `openwaggle update` reports it: up to date, not a failure, and nothing changes.
    if [ "${KEEP_INSTALLED_CHANNEL:-}" = "1" ]; then
      info "OpenWaggle is up to date on the ${CHANNEL} channel: no release is available on it yet. Set OPENWAGGLE_CHANNEL to install from another channel."
      exit 0
    fi
    error "No ${CHANNEL} release is available."
  fi
  if [ "${KEEP_INSTALLED_CHANNEL:-}" = "1" ]; then
    info "Update channel: ${CHANNEL}, kept from the installed OpenWaggle"
  elif [ -n "${DEFAULT_CHANNEL_REASON}" ]; then
    # Saving the default changes the channel of an existing install, so say so.
    info "${DEFAULT_CHANNEL_REASON}, so the installer will save the default channel, ${CHANNEL}. Set OPENWAGGLE_CHANNEL to choose another."
  else
    info "Update channel: ${CHANNEL}"
  fi
  DOWNGRADE_HINT="It is ahead of the ${CHANNEL} channel; set OPENWAGGLE_CHANNEL or OPENWAGGLE_RELEASE_TAG to install another release."
  RELEASE_JSON="$(curl_release_metadata "https://api.github.com/repos/${REPO}/releases/tags/${RELEASE_TAG}")" || \
    error "Failed to fetch release ${RELEASE_TAG}."
fi
VERSION="$(printf '%s' "${RELEASE_JSON}" | grep '"tag_name"' | head -1 | sed 's/.*"tag_name": *"\([^"]*\)".*/\1/')"
[ -z "${VERSION:-}" ] && error "Release metadata did not include a version."
info "Resolved version: ${VERSION}"

# --- Refuse a downgrade, before the download ---
refuse_downgrade "${INSTALLED_VERSION}" "${VERSION}" "${DOWNGRADE_HINT}"

# --- Determine asset name ---
if [ "${SERVER_INSTALL}" = "1" ]; then
  ASSET_PATTERN="openwaggle-host-.*-linux-${HOST_ARCH}\\.tar\\.gz"
elif [ "${PLATFORM}" = "mac" ]; then
  ASSET_PATTERN="openwaggle-.*-${ARCH_LABEL}\\.dmg"
elif [ "${PLATFORM}" = "linux" ]; then
  ASSET_PATTERN="openwaggle-.*-${ARCH_LABEL}\\.AppImage"
fi

ASSET_URL="$(select_asset_url "${RELEASE_JSON}" "${ASSET_PATTERN}")"
[ -z "${ASSET_URL:-}" ] && error "No matching asset found for ${PLATFORM}/${HOST_ARCH:-${ARCH_LABEL}}"

FILENAME="$(basename "${ASSET_URL}")"

# --- Download ---
TMPDIR="${TMPDIR:-/tmp}"
DOWNLOAD_DIR=""
API_SOURCE_URL="${RELEASE_API_URL:-${RELEASES_API_URL}}"
if [ "${SERVER_INSTALL}" = "1" ]; then
  release_url_is_allowed "${ASSET_URL}" "${API_SOURCE_URL}" || \
    error "Refusing to download release asset over an insecure URL: ${ASSET_URL}"
  DOWNLOAD_DIR="$(mktemp -d "${TMPDIR}/openwaggle-install.XXXXXX")" || \
    error "Could not create a private temporary directory for the download."
  chmod 700 "${DOWNLOAD_DIR}"
  trap 'rm -rf "${DOWNLOAD_DIR:-}"' EXIT
  DOWNLOAD_PATH="${DOWNLOAD_DIR}/${FILENAME}"
  info "Downloading ${FILENAME}…"
  curl_release_download "${ASSET_URL}" -fSL --progress-bar -o "${DOWNLOAD_PATH}"
else
  DOWNLOAD_PATH="${TMPDIR}/${FILENAME}"
  info "Downloading ${FILENAME}…"
  curl_with_retry -fSL --progress-bar -o "${DOWNLOAD_PATH}" "${ASSET_URL}"
fi

# --- Verify release ---
if [ "${SERVER_INSTALL}" = "1" ]; then
  info "Verifying release checksum…"
  verify_release_artifact "${RELEASE_JSON}" "${DOWNLOAD_PATH}" "${FILENAME}" "${API_SOURCE_URL}" "${VERSION}" || \
    error "Release verification failed; nothing was installed."
  info "Checksum verified ✓"
else
  SHA_URL="$(printf '%s' "${RELEASE_JSON}" | grep '"browser_download_url"' | sed -n "s/.*\"browser_download_url\": *\"\([^\"]*\\)\".*/\1/p" | grep "SHA256SUMS" | head -1)"
  if [ -n "${SHA_URL:-}" ]; then
    info "Verifying checksum…"
    SHA_FILE="${TMPDIR}/SHA256SUMS.txt"
    curl_with_retry -fsSL -o "${SHA_FILE}" "${SHA_URL}"
    EXPECTED="$(expected_checksum "${SHA_FILE}" "${FILENAME}")"
    if [ -n "${EXPECTED}" ]; then
      if command -v sha256sum >/dev/null 2>&1; then
        ACTUAL="$(sha256sum "${DOWNLOAD_PATH}" | awk '{print $1}')"
      else
        ACTUAL="$(shasum -a 256 "${DOWNLOAD_PATH}" | awk '{print $1}')"
      fi
      if [ "${EXPECTED}" != "${ACTUAL}" ]; then
        rm -f "${DOWNLOAD_PATH}" "${SHA_FILE}"
        error "Checksum mismatch! Expected ${EXPECTED}, got ${ACTUAL}"
      fi
      info "Checksum verified ✓"
    fi
    rm -f "${SHA_FILE}"
  fi
fi

# --- Install ---
if [ "${SERVER_INSTALL}" = "1" ]; then
  INSTALL_DIR="${HOME}/.local/bin"
  mkdir -p "${INSTALL_DIR}"
  mkdir -p "${HOST_DIR}"
  INSTALL_PATH="${INSTALL_DIR}/openwaggle"
  CURRENT_LAUNCHER="${HOST_DIR}/current/bin/openwaggle"
  take_host_update_lock_until_exit "${HOST_DIR}" || {
    rm -rf "${DOWNLOAD_DIR:-}"
    error "OpenWaggle was not updated."
  }
  if [ -x "${CURRENT_LAUNCHER}" ]; then
    info "Stopping the OpenWaggle Session Host…"
    STOP_OUTPUT="$("${CURRENT_LAUNCHER}" host stop --update --json </dev/null 2>/dev/null || true)"
    STOP_STATE="$(printf '%s\n' "${STOP_OUTPUT}" | sed -n 's/.*"state": *"\([a-z-]*\)".*/\1/p' | head -1)"
    case "${STOP_STATE}" in
      stopped|not-running|not-installed) ;;
      cancelled)
        rm -rf "${DOWNLOAD_DIR:-}"
        error "Update cancelled. OpenWaggle was not updated."
        ;;
      desktop-open)
        rm -rf "${DOWNLOAD_DIR:-}"
        error "OpenWaggle desktop app is open. Quit it, then run the installer again."
        ;;
      timed-out)
        rm -rf "${DOWNLOAD_DIR:-}"
        error "The Session Host did not stop in time. Wait for active runs to finish, then run the installer again."
        ;;
      replaced)
        rm -rf "${DOWNLOAD_DIR:-}"
        error "Another OpenWaggle process restarted the Session Host. Close it, then run the installer again."
        ;;
      *)
        rm -rf "${DOWNLOAD_DIR:-}"
        error "Could not confirm that the running Session Host stopped (state: ${STOP_STATE:-unknown}). Stop it first with \`openwaggle host stop --wait\`, then run the installer again."
        ;;
    esac
  fi
  VERSION_NO_V="${VERSION#v}"
  info "Extracting ${FILENAME} into ${HOST_DIR}/${VERSION_NO_V}…"
  extract_standalone_host_tarball "${DOWNLOAD_PATH}" "${HOST_DIR}" "${VERSION_NO_V}" "${HOST_ARCH}" || {
    rm -f "${DOWNLOAD_PATH}"
    error "Failed to extract standalone Session Host into ${HOST_DIR}/${VERSION_NO_V}."
  }
  ESCAPED_LAUNCHER="$(printf '%s' "${CURRENT_LAUNCHER}" | sed "s/'/'\"'\"'/g")"
  SHIM_TEMP_PATH="$(mktemp "${INSTALL_DIR}/.openwaggle-cli.XXXXXX")"
  {
    printf '%s\n' '#!/bin/sh'
    printf '%s\n' "${CLI_SHIM_MARKER}"
    printf 'exec '\''%s'\'' "$@"\n' "${ESCAPED_LAUNCHER}"
  } > "${SHIM_TEMP_PATH}"
  chmod +x "${SHIM_TEMP_PATH}"
  install_cli_shim_atomically "${SHIM_TEMP_PATH}" "${INSTALL_PATH}" "linux" "${HOME}/.local/share/applications/openwaggle.desktop" || {
    rm -f "${DOWNLOAD_PATH}"
    error "Could not replace ${INSTALL_PATH} safely; no unrecognized target was overwritten"
  }
  info "Installed standalone Session Host to ${HOST_DIR}/${VERSION_NO_V}"
  info "Installed CLI to ${INSTALL_PATH}"
  if ! echo "${PATH}" | grep -q "${INSTALL_DIR}"; then
    info "Add ${INSTALL_DIR} to your PATH if not already present"
  fi
  persist_selected_channel || error "Could not save the ${CHANNEL} update channel preference."
  rm -f "${DOWNLOAD_PATH}"
  release_host_update_lock "${HOST_DIR}"
  info "Running openwaggle setup…"
  SETUP_STATUS=0
  "${CURRENT_LAUNCHER}" setup ${SETUP_ARGS[@]+"${SETUP_ARGS[@]}"} </dev/null || SETUP_STATUS=$?
  exit_with_setup_status "${SETUP_STATUS}"
elif [ "${PLATFORM}" = "mac" ]; then
  APPLICATIONS_DIR="${OPENWAGGLE_APPLICATIONS_DIR:-/Applications}"
  mkdir -p "${APPLICATIONS_DIR}"
  # Physical, as running_mac_gui_pids compares bundle paths.
  APPLICATIONS_DIR="$(cd "${APPLICATIONS_DIR}" && pwd -P)"
  info "Mounting DMG and copying to ${APPLICATIONS_DIR}…"
  MOUNT_POINT="$(hdiutil attach -nobrowse -readonly "${DOWNLOAD_PATH}" 2>/dev/null | tail -1 | awk -F'\t' '{print $NF}')"
  APP_PATH="$(find "${MOUNT_POINT}" -maxdepth 1 -name '*.app' | head -1)"
  [ -z "${APP_PATH}" ] && error "No .app bundle found in DMG"
  INSTALLED_APP_PATH="${APPLICATIONS_DIR}/$(basename "${APP_PATH}")"
  # The image decides the bundle name, so check the app it really replaces before quitting it.
  INSTALLED_VERSION="$(mac_app_version "${INSTALLED_APP_PATH}")"
  refuse_downgrade "${INSTALLED_VERSION}" "${VERSION}" "${DOWNGRADE_HINT}"
  # Quit the window first: stopping the Host under an open app would only make it start another.
  quit_running_mac_app "${INSTALLED_APP_PATH}"
  stop_session_host_for_update "${INSTALLED_APP_PATH}/Contents/MacOS/OpenWaggle" \
    "${INSTALLED_VERSION}"
  rm -rf "${INSTALLED_APP_PATH}"
  cp -R "${APP_PATH}" "${APPLICATIONS_DIR}/"
  hdiutil detach "${MOUNT_POINT}" -quiet 2>/dev/null || true
  # Remove the quarantine attribute so the first launch skips the downloaded-app prompt
  xattr -rd com.apple.quarantine "${APPLICATIONS_DIR}/$(basename "${APP_PATH}")" 2>/dev/null || true
  info "Installed to ${APPLICATIONS_DIR}/$(basename "${APP_PATH}")"

  INSTALL_DIR="${HOME}/.local/bin"
  mkdir -p "${INSTALL_DIR}"
  APP_EXECUTABLE="${APPLICATIONS_DIR}/$(basename "${APP_PATH}")/Contents/MacOS/OpenWaggle"
  INSTALL_PATH="${INSTALL_DIR}/openwaggle"
  ESCAPED_APP_EXECUTABLE="$(printf '%s' "${APP_EXECUTABLE}" | sed "s/'/'\"'\"'/g")"
  SHIM_TEMP_PATH="$(mktemp "${INSTALL_DIR}/.openwaggle-cli.XXXXXX")"
  {
    printf '%s\n' '#!/bin/sh'
    printf '%s\n' "${CLI_SHIM_MARKER}"
    printf 'exec '\''%s'\'' "$@"\n' "${ESCAPED_APP_EXECUTABLE}"
  } > "${SHIM_TEMP_PATH}"
  chmod +x "${SHIM_TEMP_PATH}"
  install_cli_shim_atomically "${SHIM_TEMP_PATH}" "${INSTALL_PATH}" "mac" "${APP_EXECUTABLE}" || \
    error "Could not replace ${INSTALL_PATH} safely; no unrecognized target was overwritten"
  info "Installed CLI to ${INSTALL_DIR}/openwaggle"
  if ! echo "${PATH}" | grep -q "${INSTALL_DIR}"; then
    info "Add ${INSTALL_DIR} to your PATH if not already present"
  fi

elif [ "${PLATFORM}" = "linux" ]; then
  INSTALL_DIR="${HOME}/.local/bin"
  mkdir -p "${INSTALL_DIR}"
  mkdir -p "${APP_DIR}"
  INSTALL_PATH="${INSTALL_DIR}/openwaggle"
  APPIMAGE_PATH="${APP_DIR}/OpenWaggle.AppImage"
  # The AppImage's version, so a later install knows what its CLI supports without running it.
  APPIMAGE_VERSION_PATH="${APP_DIR}/version"
  DESKTOP_DIR="${HOME}/.local/share/applications"
  DESKTOP_PATH="${DESKTOP_DIR}/openwaggle.desktop"
  # An open app keeps running, and keeps its Host, until the user quits it and stops the Host.
  if [ ! -x "${APPIMAGE_PATH}" ] && [ -x "${APP_DIR}/host/current/bin/openwaggle" ]; then
    info "Stopping the standalone OpenWaggle Session Host before switching to the desktop app…"
    "${APP_DIR}/host/current/bin/openwaggle" host stop --update --json </dev/null >/dev/null 2>&1 || true
  fi
  stop_session_host_for_update "${APPIMAGE_PATH}" "${INSTALLED_CLI_VERSION}"
  install_executable_atomically "${DOWNLOAD_PATH}" "${APPIMAGE_PATH}"
  printf '%s\n' "${VERSION#v}" > "${APPIMAGE_VERSION_PATH}"
  ESCAPED_APPIMAGE_PATH="$(printf '%s' "${APPIMAGE_PATH}" | sed "s/'/'\"'\"'/g")"
  SHIM_TEMP_PATH="$(mktemp "${INSTALL_DIR}/.openwaggle-cli.XXXXXX")"
  {
    printf '%s\n' '#!/bin/sh'
    printf '%s\n' "${CLI_SHIM_MARKER}"
    printf 'exec env OPENWAGGLE_CLI_OUTPUT_FD=3 '\''%s'\'' "$@" 3>&1 1>/dev/null\n' "${ESCAPED_APPIMAGE_PATH}"
  } > "${SHIM_TEMP_PATH}"
  chmod +x "${SHIM_TEMP_PATH}"
  install_cli_shim_atomically "${SHIM_TEMP_PATH}" "${INSTALL_PATH}" "linux" "${DESKTOP_PATH}" || \
    error "Could not replace ${INSTALL_PATH} safely; no unrecognized target was overwritten"

  write_linux_desktop_entry "${DESKTOP_DIR}" "${APPIMAGE_PATH}"

  SYSTEMD_UNIT_PATH="$(host_systemd_unit_path)"
  if [ -f "${SYSTEMD_UNIT_PATH}" ]; then
    info "Updating openwaggle-host.service to run the desktop app's Session Host (one Host per account)…"
    if run_installed_cli "linux" "${APPIMAGE_PATH}" setup --yes --skip-providers >/dev/null 2>&1; then
      info "openwaggle-host.service now runs the desktop app's Session Host. The standalone Host in ${APP_DIR}/host is no longer used."
    else
      info "Run \`openwaggle setup --yes --skip-providers\` to point openwaggle-host.service at the desktop app's Session Host."
    fi
  fi

  info "Installed app to ${APPIMAGE_PATH}"
  info "Installed CLI to ${INSTALL_PATH}"
  if ! echo "${PATH}" | grep -q "${INSTALL_DIR}"; then
    info "Add ${INSTALL_DIR} to your PATH if not already present"
  fi
fi

persist_selected_channel || error "Could not save the ${CHANNEL} update channel preference."
rm -f "${DOWNLOAD_PATH}"
animate_ready
launch_installed_app
