# Trademarks

The source code of Kennedy is free software under the
[GNU General Public License v3.0 or later](LICENSE). You may use, study, modify and share it under
the terms of that license.

The license covers the code. It does **not** grant rights to the following, which belong to
**Sheolware** (https://www.sheolware.com):

- the names **Kennedy** and **Kennedy HX-900**
- the name and logo of **Sheolware**
- the Kennedy logo and application icon

## Allowed without asking

- Building and using the unmodified software under its original name.
- Redistributing the unmodified, official release under the original name, for example in a
  distribution repository, as long as it is not presented as endorsed by Sheolware.
- Referring to the project by name, for example "based on Kennedy" or "a fork of Kennedy".

## Not allowed without written permission

- Publishing a modified version under the name "Kennedy" or "Kennedy HX-900", or with the Kennedy
  logo or icon.
- Using the names or logos in a way that suggests Sheolware made, endorses or supports a product
  or service it does not.
- Publishing a modified version whose overall appearance (name, icon, colors, layout and theme
  together) is so close to the official Kennedy that users could mistake it for the official app
  or for a release by Sheolware.

## Look and feel

The interface code (HTML, CSS and JavaScript) is covered by the GPL like the rest of the source,
so you may reuse parts of it. We ask that forks and derived apps give themselves their own visual
identity, with their own colors and theme, instead of shipping the Kennedy HX-900 look unchanged.

## Forks

If you publish a modified version, please:

- give it a different name and icon
- change the application id `com.sheolware.kennedy-hx900` (in `package.json`, `electron/main.js`,
  `backend/src/store.rs` and `install.sh`) to an identifier you own, so your version keeps its
  settings apart from the official one
- change the install name `kennedy-hx900` in `install.sh` so your version does not overwrite the
  official one
- remove the Sheolware links from the app, or state clearly that your version is not affiliated
  with Sheolware

This protects users from modified builds that look like the official one.

For permission requests, contact Sheolware through https://www.sheolware.com.
