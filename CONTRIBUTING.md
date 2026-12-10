# Contributing to Kennedy

Thank you for your interest in Kennedy. Bug reports, translations and code contributions are
welcome.

Kennedy is developed and maintained by **Sheolware** (https://www.sheolware.com).

## Before you start

- For security problems, do not open a public issue. Follow [SECURITY.md](SECURITY.md).
- For larger changes, open an issue first so the approach can be agreed before you write code.

## Reporting bugs

Include:

- operating system and version (for example Ubuntu 24.04, Fedora 41, Windows 11)
- install method (`install.sh`, `install.sh --system`, or the Windows installer)
- Kennedy version
- what you did, what you expected, and what happened
- for playback problems, the file format or the kind of stream (radio, M3U, HLS, MPEG-TS)

## Development setup

```sh
npm ci
npm run dev                # build the backend and run the app
```

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change.
3. Make sure the tests pass before you open the pull request:

   ```sh
   npm test
   npm run test:backend
   ```

4. Describe what changed and how you tested it.

## Code style

- Match the style of the surrounding code.
- Write user-facing text in plain, short English and add new strings to `src/i18n/en.json`.
- Do not load fonts, scripts or images from the network. Put third-party files in `src/vendor`
  together with their license.
- Keep the security checks in `electron/security.js` and `backend/src/security.rs` intact. URLs
  from playlists and stations are untrusted input.

## License

By contributing, you agree that your contributions are licensed under the
[GNU General Public License v3.0 or later](LICENSE), the license of this project.

The names "Kennedy", "Kennedy HX-900" and "Sheolware" and the Kennedy logo are not covered by the
code license. See [TRADEMARKS.md](TRADEMARKS.md).
