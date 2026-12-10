#!/usr/bin/env bash
set -euo pipefail

APP=kennedy-hx900
NAME="Kennedy"
APP_ID=com.sheolware.kennedy-hx900
LEGACY_APP_ID=dev.centaurs.kennedy-hx900
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD="$ROOT/dist/linux-unpacked"

mode=user
build=1
action=install
purge=0
prefix=""

usage() {
  cat <<'USAGE'
Kennedy installer for Linux.

  ./install.sh                build, then install for the current user (~/.local)
  ./install.sh --system       build, then install for all users (/usr/local, asks for sudo)
  ./install.sh --no-build     install the existing dist/linux-unpacked without building
  ./install.sh --prefix DIR   install under DIR instead of ~/.local or /usr/local
  ./install.sh --uninstall    remove an installation (use the same --system/--prefix)
  ./install.sh --uninstall --purge   also delete this user's settings and library

Building needs Node.js 22.17+ with npm, and Rust (cargo). Run the script as your
normal user, also with --system: it only uses sudo to copy files.
USAGE
}

die() { echo "install.sh: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --user) mode=user ;;
    --system) mode=system ;;
    --no-build) build=0 ;;
    --uninstall) action=uninstall ;;
    --purge) purge=1 ;;
    --prefix)
      [ $# -ge 2 ] || die "--prefix needs a directory"
      prefix="$2"
      shift
      ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
  shift
done

[ "$(uname -s)" = Linux ] || die "this installer is for Linux"

if [ -z "$prefix" ]; then
  if [ "$mode" = system ]; then prefix=/usr/local; else prefix="$HOME/.local"; fi
fi
case "$prefix" in /*) ;; *) prefix="$PWD/$prefix" ;; esac

APPDIR="$prefix/lib/$APP"
BINDIR="$prefix/bin"
DESKTOP="$prefix/share/applications/$APP.desktop"
ICON="$prefix/share/icons/hicolor/512x512/apps/$APP.png"

SUDO=""
if [ "$mode" = system ] && [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null || die "--system needs root rights; install sudo or run as root with --no-build"
  SUDO=sudo
fi

LAUNCHER_MARK="# KENNEDY HX-900 launcher"
PLATFORM_ARG="--ozone-platform=x11"

sh_quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

desktop_quote() {
  local s=$1
  s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//\`/\\\`}; s=${s//\$/\\\$}
  printf '"%s"' "$s"
}

refresh_menus() {
  if command -v update-desktop-database >/dev/null; then
    $SUDO update-desktop-database -q "$prefix/share/applications" 2>/dev/null || true
  fi
  if command -v gtk-update-icon-cache >/dev/null && [ -f "$prefix/share/icons/hicolor/index.theme" ]; then
    $SUDO gtk-update-icon-cache -q -t -f "$prefix/share/icons/hicolor" 2>/dev/null || true
  fi
}

app_running() {
  pgrep -f -- "$APPDIR/$APP" >/dev/null 2>&1
}

uninstall() {
  app_running && die "$NAME is running; close it first"
  step "Removing $NAME from $prefix"
  $SUDO rm -rf -- "$APPDIR"
  if [ -L "$BINDIR/$APP" ] || grep -qs "^$LAUNCHER_MARK" "$BINDIR/$APP"; then $SUDO rm -f -- "$BINDIR/$APP"; fi
  $SUDO rm -f -- "$DESKTOP" "$ICON"
  refresh_menus

  local config="${XDG_CONFIG_HOME:-$HOME/.config}"
  if [ "$purge" = 1 ]; then
    rm -rf -- "$config/$APP_ID" "$config/$LEGACY_APP_ID" "$config/$APP"
    echo "Removed this user's settings and library."
  else
    echo "Settings and library were kept in:"
    echo "  $config/$APP_ID"
    [ ! -d "$config/$LEGACY_APP_ID" ] || echo "  $config/$LEGACY_APP_ID"
    echo "  $config/$APP"
    echo "Run again with --uninstall --purge to delete them."
  fi
}

build_app() {
  [ "$(id -u)" -ne 0 ] || die "do not build as root; run ./install.sh as your normal user (it uses sudo only to copy files), or pass --no-build"
  command -v node >/dev/null || die "Node.js is missing (22.17 or newer is required)"
  command -v npm >/dev/null || die "npm is missing"
  command -v cargo >/dev/null || die "Rust is missing; install it from https://rustup.rs"
  node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=17)?0:1)' \
    || die "Node.js $(node --version) is too old; 22.17 or newer is required"

  cd "$ROOT"
  if [ ! -d node_modules ]; then
    step "Installing build tools (npm ci)"
    npm ci
  fi
  if [ ! -f node_modules/electron/path.txt ]; then
    step "Downloading Electron"
    npm run electron:fetch
  fi

  step "Building the backend (cargo, release)"
  cargo build --locked --release --manifest-path backend/Cargo.toml

  step "Building the application"
  ./node_modules/.bin/electron-builder --linux --dir
}

write_uninstaller() {
  local tmp
  tmp="$(mktemp)"
  {
    printf '#!/bin/sh\n'
    printf 'APPDIR=%s\n' "$(sh_quote "$APPDIR")"
    printf 'LAUNCHER=%s\n' "$(sh_quote "$BINDIR/$APP")"
    printf 'DESKTOP=%s\n' "$(sh_quote "$DESKTOP")"
    printf 'ICON=%s\n' "$(sh_quote "$ICON")"
    printf 'PREFIX=%s\n' "$(sh_quote "$prefix")"
    printf 'LAUNCHER_MARK=%s\n' "$(sh_quote "$LAUNCHER_MARK")"
    printf 'SYSTEM=%s\n' "$([ "$mode" = system ] && echo 1 || echo 0)"
    cat <<'EOF'

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in
  tr*)
    T_ASK="Kennedy bu bilgisayardan kaldırılsın mı?

Ayarlarınız ve çalma listeniz silinmez."
    T_YES="Kaldır"; T_NO="Vazgeç"
    T_OPEN="Kennedy şu an açık. Önce uygulamayı kapatın."
    T_DONE="Kennedy kaldırıldı."
    T_FAIL="Kennedy kaldırılamadı." ;;
  *)
    T_ASK="Remove Kennedy from this computer?

Your settings and library are kept."
    T_YES="Uninstall"; T_NO="Cancel"
    T_OPEN="Kennedy is running. Close it first."
    T_DONE="Kennedy has been removed."
    T_FAIL="Kennedy could not be removed." ;;
esac

say() {
  if command -v kdialog >/dev/null; then kdialog --title Kennedy --msgbox "$1"
  elif command -v zenity >/dev/null; then zenity --info --title=Kennedy --text="$1"
  elif command -v notify-send >/dev/null; then notify-send Kennedy "$1"
  else printf '%s\n' "$1" >&2
  fi
}

ask() {
  if command -v kdialog >/dev/null; then
    kdialog --title Kennedy --icon kennedy-hx900 --warningyesno "$T_ASK" --yes-label "$T_YES" --no-label "$T_NO"
  elif command -v zenity >/dev/null; then
    zenity --question --title=Kennedy --text="$T_ASK" --ok-label="$T_YES" --cancel-label="$T_NO"
  elif [ -t 0 ]; then
    printf '%s [y/N] ' "$T_ASK"
    read -r answer
    case "$answer" in [yYeE]*) return 0 ;; esac
    return 1
  else
    return 1
  fi
}

remove() {
  rm -rf -- "$APPDIR"
  if grep -qs "^$LAUNCHER_MARK" "$LAUNCHER"; then rm -f -- "$LAUNCHER"; fi
  rm -f -- "$DESKTOP" "$ICON"
  if command -v update-desktop-database >/dev/null; then
    update-desktop-database -q "$PREFIX/share/applications" 2>/dev/null
  fi
  if command -v gtk-update-icon-cache >/dev/null && [ -f "$PREFIX/share/icons/hicolor/index.theme" ]; then
    gtk-update-icon-cache -q -t -f "$PREFIX/share/icons/hicolor" 2>/dev/null
  fi
  [ ! -e "$APPDIR" ]
}

if [ "${1:-}" = --remove ]; then remove; exit $?; fi

if pgrep -f -- "$APPDIR/kennedy-hx900" >/dev/null 2>&1; then say "$T_OPEN"; exit 1; fi
ask || exit 0

if [ "$SYSTEM" = 1 ] && [ "$(id -u)" -ne 0 ]; then
  pkexec /bin/sh "$0" --remove || { say "$T_FAIL"; exit 1; }
else
  remove || { say "$T_FAIL"; exit 1; }
fi
if command -v kbuildsycoca6 >/dev/null; then kbuildsycoca6 >/dev/null 2>&1; fi
say "$T_DONE"
EOF
  } >"$tmp"
  $SUDO install -m 755 -- "$tmp" "$APPDIR/uninstall.sh"
  rm -f -- "$tmp"
}

install_app() {
  [ -x "$BUILD/$APP" ] && [ -x "$BUILD/resources/$APP" ] && [ -d "$BUILD/resources/web" ] \
    || die "no complete build in $BUILD; run without --no-build"
  [ -f "$ROOT/electron/icon.png" ] || die "icon missing: $ROOT/electron/icon.png"

  app_running && die "$NAME is running; close it first"
  step "Installing to $APPDIR"
  $SUDO mkdir -p -- "$prefix/lib" "$BINDIR" "$(dirname "$DESKTOP")" "$(dirname "$ICON")"
  $SUDO rm -rf -- "$APPDIR.new"
  $SUDO cp -a -- "$BUILD" "$APPDIR.new"
  $SUDO rm -f -- "$APPDIR.new/resources/default_app.asar"
  $SUDO rm -rf -- "$APPDIR"
  $SUDO mv -- "$APPDIR.new" "$APPDIR"

  if [ "$mode" = system ]; then
    $SUDO chown root:root "$APPDIR/chrome-sandbox"
    $SUDO chmod 4755 "$APPDIR/chrome-sandbox"
  elif command -v unshare >/dev/null && ! unshare --user --map-root-user true 2>/dev/null; then
    echo "WARNING: this system blocks unprivileged user namespaces, so the app may not start" >&2
    echo "         from a per-user install. Use: ./install.sh --system" >&2
  fi

  local launcher
  launcher="$(mktemp)"
  printf '#!/bin/sh\n%s\nexec %s %s "$@"\n' "$LAUNCHER_MARK" "$(sh_quote "$APPDIR/$APP")" "$PLATFORM_ARG" >"$launcher"
  $SUDO rm -f -- "$BINDIR/$APP"
  $SUDO install -m 755 -- "$launcher" "$BINDIR/$APP"
  rm -f -- "$launcher"
  $SUDO install -m 644 -- "$ROOT/electron/icon.png" "$ICON"
  write_uninstaller

  local tmp
  tmp="$(mktemp)"
  cat >"$tmp" <<EOF
[Desktop Entry]
Type=Application
Name=$NAME
GenericName=Music Player
Comment=Integrated music, radio and TV player
Exec=$(desktop_quote "$APPDIR/$APP") $PLATFORM_ARG
Icon=$APP
Terminal=false
Categories=AudioVideo;Audio;Player;
Keywords=music;radio;tv;player;
StartupWMClass=$APP
Actions=uninstall;

[Desktop Action uninstall]
Name=Uninstall
Name[tr]=Kaldır
Icon=edit-delete
Exec=$(desktop_quote "$APPDIR/uninstall.sh")
EOF
  $SUDO install -m 644 -- "$tmp" "$DESKTOP"
  rm -f -- "$tmp"
  refresh_menus

  echo
  echo "$NAME is installed. Start it from the application menu or with:"
  case ":$PATH:" in
    *":$BINDIR:"*) echo "  $APP" ;;
    *) echo "  $BINDIR/$APP"; echo "($BINDIR is not in your PATH.)" ;;
  esac
}

if [ "$action" = uninstall ]; then
  uninstall
  exit 0
fi

[ "$purge" = 0 ] || die "--purge only works together with --uninstall"
app_running && die "$NAME is running; close it first"
if [ "$build" = 1 ]; then build_app; fi
install_app
