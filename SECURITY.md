# Security Policy

Kennedy opens files, playlists and streams from many sources and runs a local backend server.
Security reports are taken seriously and handled with priority by **Sheolware**.

## Supported versions

Security fixes are released for the latest published version only. Please update before you
report a problem.

## Reporting a vulnerability

**Do not open a public issue for security problems.**

Report privately through one of these channels:

- the **Report a vulnerability** button in the repository's Security tab (GitHub private
  vulnerability reporting)
- the contact options on https://www.sheolware.com

Please include:

- the affected version, operating system and install method
- a description of the problem and its impact
- steps to reproduce, or a proof of concept (for example a crafted file, playlist or stream)

## What to expect

- Acknowledgement of your report within **3 working days**
- An initial assessment within **10 working days**
- A fix, release and public advisory, coordinated with you

You are credited in the advisory unless you ask not to be.

## Scope

In scope:

- a media file, playlist, station entry or stream that runs code, reads or writes files outside
  what the user opened, or crashes the backend
- other local users or web pages reaching the local backend server
- requests to local network or internal addresses triggered by a playlist or stream
- `install.sh` touching files outside its own install locations

Out of scope:

- the content of radio stations, playlists or streams the user added
- problems that need an attacker who already controls the user's account
- issues in third-party software (Electron, Chromium, codecs) that should be reported to those
  projects
