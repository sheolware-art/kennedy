# Kennedy

A music player, video player, internet radio and TV player in one window, styled after a classic hi-fi
system: the **Kennedy HX-900**.

Built with Electron and a Rust backend. The backend reads, decodes and analyses your files
locally, and the interface is plain HTML, CSS and JavaScript. Kennedy has no telemetry and keeps
no account.

Kennedy is free and open source software, developed by **Sheolware** and released under the
[GNU General Public License v3.0 or later](LICENSE).

- Website: https://www.sheolware.com/kennedy/
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security reports: [SECURITY.md](SECURITY.md)

<p align="center">
  <img src="docs/screenshots/kn-ana.webp" width="560" alt="Kennedy playing music, with the spectrum, waveform and playlist">
</p>

## Screenshots

| | |
|---|---|
| ![Internet radio](docs/screenshots/kn-radyo.webp) | ![TV](docs/screenshots/kn-tv.webp) |
| Internet radio, filtered by country, region and genre | TV channels |
| ![Equalizer](docs/screenshots/kn-ekolayzer.webp) | ![Video](docs/screenshots/kn-video.webp) |
| 10-band equalizer and loudness meter | Local video files |
| ![Settings](docs/screenshots/kn-ayarlar.webp) | ![Mini window](docs/screenshots/kn-mini.webp) |
| Accent colors, crossfade, volume leveling and sleep timer | The mini window |

---

## Features

**Music**

- Add single files or whole folders, or drop them on the window
- Formats: MP3, M4A / M4B, AAC, FLAC, ALAC, WAV, AIFF, OGG / OGA, Opus
- Cover art, tags and synced lyrics (LRC and embedded lyrics)
- 10-band graphic equalizer with presets, crossfade and volume leveling
- Spectrum analyser and VU meters, sleep timer, shuffle and repeat
- Mini player and selectable accent color

**Radio**

- Thousands of stations from the community [Radio Browser](https://www.radio-browser.info)
  directory
- Filter by country, state or city, and genre
- Favourites

**Video and TV**

- Local video files: MP4, M4V, MKV, WebM, MOV, AVI
- Live TV and streams from M3U playlists or a single stream URL, including MPEG-TS and HLS

Kennedy ships with no music, playlists or channels. The sample list shown on first start uses
made-up names, has no audio and disappears when you add your own files. You add your own sources
and are responsible for having the right to use them.

---

## Network use

Kennedy only goes online for what you ask it to play:

- the Radio Browser API, to list radio stations, and the stations you play
- the M3U playlists and stream URLs you add

Your library, playlists and settings stay on your computer:

| System | Settings folder |
|--------|-----------------|
| Linux | `~/.config/com.sheolware.kennedy-hx900` |
| Windows | `%APPDATA%\com.sheolware.kennedy-hx900` |
| macOS | `~/Library/Application Support/com.sheolware.kennedy-hx900` |

---

## Download

Ready-made builds are on the [Releases](https://github.com/sheolware-art/kennedy/releases/latest) page:

| System | File |
|--------|------|
| Linux (x64 / ARM64) | `.AppImage`, `.deb`, `.rpm` or `.tar.gz` |
| Windows 10 / 11 (x64) | `Kennedy-Setup-x64.exe` |
| macOS 11+ (Apple silicon) | `Kennedy-mac-arm64.dmg` |
| macOS 11+ (Intel) | `Kennedy-mac-x64.dmg` |

The builds are not code-signed yet:

- **Windows:** if SmartScreen appears, click **More info**, then **Run anyway**.
- **macOS:** the first time, right-click Kennedy in Applications and choose **Open**. If macOS still
  refuses, open **System Settings → Privacy & Security** and click **Open Anyway**.

Each release lists SHA-256 checksums in `SHA256SUMS.txt`.

---

## Build and install from source on Linux

1. Install the build requirements listed under [Build from source](#build-from-source).
2. In the source folder, run:

```sh
./install.sh              # build and install for the current user (~/.local)
./install.sh --system     # build and install for all users (/usr/local, asks for sudo)
./install.sh --no-build   # install the existing build in dist/linux-unpacked
```

To remove it:

```sh
./install.sh --uninstall           # remove the app (add --system if you installed it that way)
./install.sh --uninstall --purge   # also delete your settings and library
```

Run `./install.sh --help` for all options.

---

## Build from source

Requirements:

- Node.js 22.17 or newer, with npm
- Rust 1.89 or newer, with cargo (https://rustup.rs)

```sh
npm ci              # install the build tools
npm run dev         # build the backend and run the app
npm run dist        # build a Linux release in dist/linux-unpacked
npm run dist:win    # cross-build the Windows installer (needs the x86_64-pc-windows-gnu target)
```

Tests:

```sh
npm test               # interface, security and resource tests
npm run test:backend   # Rust backend tests
```

---

## Project layout

```
electron/          Electron main process, preload and window security
backend/           Rust backend: decoding, metadata, streams and storage
backend/vendor/    a modified copy of tiny_http (see below)
src/               the interface: HTML, CSS, JavaScript, translations and assets
tests/             tests for the interface, the backend and Electron
build/             icons and the Windows build configuration
install.sh         build, install and remove on Linux
```

---

## License

Copyright © 2026 Sheolware

Kennedy is free software: you can redistribute it and/or modify it under the terms of the GNU
General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

Kennedy is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even
the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
[GNU General Public License](LICENSE) for more details.

### Trademarks

The names "Kennedy", "Kennedy HX-900" and "Sheolware", the Sheolware logo and the Kennedy logo and
icon are not covered by the code license. Modified versions must use a different name and icon
and must not look so close to the official app that users could mistake one for the other. See
[TRADEMARKS.md](TRADEMARKS.md).

Linux distributions and app stores such as Flathub, Debian, Fedora, Arch, Homebrew and winget
are welcome to package Kennedy under its own name and icon; see
[TRADEMARKS.md](TRADEMARKS.md#packages-from-distributions-and-app-stores).

### Third-party components

| Component | License |
|-----------|---------|
| [Electron](https://www.electronjs.org) | MIT |
| [tiny_http](https://github.com/tiny-http/tiny-http) (`backend/vendor/tiny_http`, modified for Kennedy) | MIT / Apache-2.0, see the license files in that folder |
| Rust crates (symphonia, lofty, reqwest, serde and others) | MIT / Apache-2.0 / MPL-2.0 |
| [Video.js](https://videojs.com) (`src/vendor/video.min.js`) | Apache-2.0, see `src/vendor/video.js.LICENSE.txt` |
| [mpegts.js](https://github.com/xqq/mpegts.js) (`src/vendor/mpegts.js`) | Apache-2.0, see `src/vendor/mpegts.js.LICENSE.txt` |
| [Lucide](https://lucide.dev) icons (`src/vendor/lucide.min.js`) | ISC |
| [Michroma](https://fonts.google.com/specimen/Michroma) typeface (`src/assets/fonts`) | SIL Open Font License 1.1, see `src/assets/fonts/Michroma/OFL.txt` |

Radio station data comes from [Radio Browser](https://www.radio-browser.info).

---

**Sheolware** · https://www.sheolware.com
