# Desktop application installers

GitHub builds the desktop application installers (workflow `.github/workflows/desktop.yml`, "Desktop installers"):

| System | Files |
|---|---|
| Windows | `OpenFlyover_<version>_x64-setup.exe` (NSIS) and `OpenFlyover_<version>_x64_fr-FR.msi` |
| macOS | `OpenFlyover_<version>_universal.dmg` (Apple Silicon and Intel) |
| Linux | `OpenFlyover_<version>_amd64.AppImage` and `OpenFlyover_<version>_amd64.deb` (Ubuntu 22.04, Debian 12 or newer) |

Allow 15 to 30 minutes per system (the Rust cache shortens later runs). The application can update itself from these
releases once the update key is set up: see [Automatic updates](#automatic-updates-maintainer-setup).

## The project file type (`.opnflvr`)

The installers register the `.opnflvr` file type (« Projet OpenFlyover », `bundle.fileAssociations`): a double-click opens the project in the app. The document icon is the application's on Windows with the `.exe` (NSIS) installer; with the `.msi` it is generic (the WiX template has no icon for a file type), macOS has no per-type icon in the configuration, and on Linux the deb installs `src-tauri/mime/openflyover-opnflvr.xml` (shared-mime-info) so that the type is known. On Windows and Linux a second double-click while the app runs starts a second instance (no single-instance plugin).

## What the installers show

The installers use the colours of the application (the « Atelier » palette: cool grey paper, graphite ink, blue accent, glacier).

- **Windows `.exe` (NSIS)**: wizard in French; header image (ink band, logo, name), sidebar image on the welcome and finish pages (the 3D view of the app with the logo and the name), then the licence page with « J'accepte » (the MIT licence followed by a reminder of the licences of the products used and of the data sources). `installMode` is `both`: the wizard asks whether to install for the current user (`%LOCALAPPDATA%\OpenFlyover`) or for all users (`Program Files`). Tauri's `both` mode starts the installer elevated in every case, so Windows shows an administrator prompt even for a current-user install; the default of Tauri, without this line, is the current user only with no prompt (`"currentUser"`). An update installed from the app runs the same installer, so it asks for elevation again.
- **Windows `.msi`**: dialogs in French, same banner and welcome image, licence dialog from the same text.
- **macOS `.dmg`**: window with the 3D view of the app as a banner, an arrow towards the Applications folder; the licence is shown as a dialog to accept when the disk image is opened (to remove it: add `src-tauri/tauri.macos.conf.json` with `{"bundle":{"licenseFile":null}}`).
- **Linux (`.deb`, AppImage)**: no visual customisation is possible; the deb installs the licence text as `/usr/share/doc/open-flyover/copyright`. `THIRD_PARTY_NOTICES.md` (full licence texts) is installed next to the application by all of them.

The images and licence pages are build inputs committed in `src-tauri/installer/` (`nsis-header.bmp` 150×57, `nsis-sidebar.bmp` 164×314, `wix-banner.bmp` 493×58, `wix-dialog.bmp` 493×312, `dmg-background.png` 660×400, `license.rtf`, `license.txt`), referenced by `bundle.licenseFile`, `bundle.windows.nsis`, `bundle.windows.wix`, `bundle.macOS.dmg` and `bundle.linux.deb.files` in `tauri.conf.json` (`licenseFile` must stay an RTF: WiX requires one).

- Images: `npm run installer-assets` (needs a Chromium, `OPENFLYOVER_CHROME` if it is not found). They are composed from `scripts/installer-hero.jpg`, a real screenshot of the 3D view: replace that file to change the picture, then commit the result.
- Licence pages: `npm run notices` regenerates them after `THIRD_PARTY_NOTICES.md`; `node scripts/installer-license.mjs` alone rebuilds them from the committed notices.

## Building the installers

**To try them out**: on GitHub, *Actions* tab › "Desktop installers" › *Run workflow* (any branch) › *Run workflow*.

**For a release**:

1. Put the same number in the five places that carry it, for example `1.0.0`: `package.json` (`version`), `package-lock.json`
   (the two `version` fields at the top), `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the `openflyover` entry of
   `src-tauri/Cargo.lock` (`cargo test --locked` fails if the lock file disagrees). The one in `tauri.conf.json` appears in
   the file names and the update check; the one in `package.json` is shown by the diagnostic report and « À propos et mises à jour » (the OpenFlyover menu).
2. Rename the `## Unreleased` heading of `CHANGELOG.md` to the version and month (for example `## 1.0.0 (December 2026)`), and add the « Nouveautés » entry of the
   version (`src/ui/whatsNew.ts` and `news.vNN.*` in each `src/i18n/<language>/news.ts`): the handbook's « Release procedure » has the details.
3. Only if a dependency changed: regenerate the third-party licenses with `npm run notices` (after `npm ci`; a few seconds: the licences already in
   `THIRD_PARTY_NOTICES.md` are reused, only the crates new since then are asked of crates.io, one a second) and commit `THIRD_PARTY_NOTICES.md` and `src-tauri/installer/license.rtf` / `license.txt`: they are shipped with the installers.
4. Open the pull request from a branch `release/1.0.0` and merge it: `release-tag.yml` tags the merge commit `v1.0.0` and
   starts this workflow on it. A pull request from any other branch name gets no tag. By hand, the same:
   `git tag -a v1.0.0 -m "OpenFlyover 1.0.0"`, then `git push origin v1.0.0` (any tag starting with `v` starts the workflow).

When a change to `master` updates a dependency the app ships (not a dev-only npm package, nor a crate of a build script, a procedural
macro or the tests), `release-pr.yml` does steps 1 and
3 and the `CHANGELOG.md` of step 2 (no « Nouveautés » entry) for the next patch version and opens the pull request `release/X.Y.Z`; merging it is all that is left. It needs
Settings › Actions › General › « Allow GitHub Actions to create and approve pull requests ».

## Where to download them

- After *Run workflow* or a tag: *Actions* › the workflow run › at the bottom, *Artifacts* (one zip file per
  installer, kept 90 days).
- After a tag, in addition: *Releases*, the release `OpenFlyover v1.0.0` with all the installers and, as its notes, the section of the version in `CHANGELOG.md`, **published
  automatically** when the three builds have ended, if it holds the Windows and the Linux installers (public on a public
  repository). Until then it is a draft that only the repository owner can see. If Windows or Linux fails, it stays a
  draft: re-run the failed job (*Re-run failed jobs*), which publishes it at the end, or publish it by hand (*Edit* ›
  *Publish release*). A macOS failure does not prevent the publication, but the job waits for the macOS build to end
  (GitHub macOS runners often wait or time out): re-run it later, it adds the .dmg and its latest.json entry to the same release.

## Without a certificate (current situation)

The installers work, but the system warns at first launch:

- **Windows** (SmartScreen, "Windows protected your PC"): click **More info**, then
  **Run anyway**.
- **macOS**: the application is only signed "ad hoc" (`signingIdentity: "-"` in `tauri.conf.json`; without it,
  an Apple Silicon Mac reports it as "damaged"). At first launch: right-click the application › **Open** ›
  **Open**. Since macOS 15, if this is not offered: *System Settings* › *Privacy & Security* › at the bottom,
  **Open Anyway**.
- **Linux**: nothing to sign. AppImage: make it executable (`chmod +x OpenFlyover_*.AppImage`), then run it. Debian
  package: `sudo apt install ./OpenFlyover_*.deb`.

## Adding the certificates later

The certificates stay in the repository **secrets**, never in a file: *Settings* › *Secrets and variables* ›
*Actions* › *New repository secret*. As soon as they are present, the workflow signs; otherwise it builds unsigned.

### Windows (Authenticode)

You need a code signing certificate (`.pfx` file with its private key and its password). Method followed:
<https://v2.tauri.app/distribute/sign/windows/> (the certificate is imported into the user store, then Tauri
signs with its thumbprint, DigiCert timestamp, SHA-256).

| Secret | Content |
|---|---|
| `WINDOWS_CERTIFICATE` | the `.pfx` file in base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | the `.pfx` password |

Convert the `.pfx` to base64, on Windows: `certutil -encode certificat.pfx certificat-base64.txt`, then paste the whole
content of the text file into the secret (the `-----BEGIN…` and `-----END…` lines can stay). On Linux or
macOS: `openssl base64 -A -in certificat.pfx -out certificat-base64.txt`.

A new certificate does not remove the SmartScreen warning right away: Windows removes it once the application has gained
a reputation (number of downloads). Certificates on a hardware key or in the cloud (Azure Trusted Signing…)
cannot be exported as `.pfx`: they need a signing command (`bundle.windows.signCommand`), to be added in that case.

### macOS (Developer ID and notarization)

You need an Apple Developer account and a **Developer ID Application** certificate, exported from Keychain as `.p12`. Method
followed: <https://v2.tauri.app/distribute/sign/macos/>.

| Secret | Content |
|---|---|
| `APPLE_CERTIFICATE` | the `.p12` file in base64: `openssl base64 -A -in certificat.p12 -out certificat-base64.txt` |
| `APPLE_CERTIFICATE_PASSWORD` | the password chosen when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | the certificate name, for example `Developer ID Application: First Last (ABCDE12345)` (`security find-identity -v -p codesigning`) |
| `APPLE_ID` | the Apple account email address (notarization) |
| `APPLE_PASSWORD` | an **app-specific password** created on <https://account.apple.com> (not the account password) |
| `APPLE_TEAM_ID` | the team ID (10 characters, *Membership* page of the developer account) |

The first three are enough to sign; the last three add notarization, which removes the
Gatekeeper warning.

## Automatic updates: maintainer setup

The desktop application has a **« Rechercher une mise à jour »** button (the OpenFlyover menu on the logo, « À propos et mises à jour »). It
reads the release feed on GitHub **only when pressed** (no check at start-up, nothing in the background, nothing
installed silently), shows the new version and its notes, then « Installer et redémarrer » downloads it, checks its
signature, installs it and restarts the app (it asks first, and is refused during an export). The website never shows it.

Updates are signed with a key pair of your own, separate from the Windows and Apple certificates. Without the key
secret, nothing changes: the installers are built as before and the button answers « Les mises à jour ne sont pas disponibles
dans cette version de l'application. » (the updater is only switched on in builds made with `src-tauri/updater.conf.json`).

**Status of this repository**: steps 1 to 3 below are done. The public key is committed in `src-tauri/updater.conf.json`
(together with `createUpdaterArtifacts`, the endpoint and `windows.installMode: "passive"`, which makes the Windows update
install without a wizard), and the repository secret `TAURI_SIGNING_PRIVATE_KEY` exists (check with `gh secret list` or *Settings* ›
*Secrets and variables* › *Actions*; no password secret is set, which is right only if the key was generated with an empty
password). What a maintainer must keep safe is the **private key file**: lose it and no installed copy can update. Every
release carries the update packages; to add a new maintainer or machine, only the secret matters (the key file is not needed to release).

### Steps

1. **Generate the key pair**, once, on your machine (after `npm ci`):

   ```bash
   mkdir -p ~/.tauri
   npx tauri signer generate -w ~/.tauri/openflyover.key
   ```

   It asks for a password (it may stay empty) and writes two files: `~/.tauri/openflyover.key` (**private**) and
   `~/.tauri/openflyover.key.pub` (public). Keep the private key and its password in your password manager, outside
   the repository, and **back them up**: an app can only be updated with a package signed by the key it was built with,
   so if the key is lost, installed copies can never update and have to be reinstalled by hand.
2. **Create the two repository secrets** (*Settings* › *Secrets and variables* › *Actions* › *New repository secret*):

   | Secret | Content |
   |---|---|
   | `TAURI_SIGNING_PRIVATE_KEY` | the whole content of the private key file: `cat ~/.tauri/openflyover.key` |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | the password chosen in step 1 (leave this secret out if it was empty) |

   As soon as `TAURI_SIGNING_PRIVATE_KEY` exists, the workflow (step « Updater key (optional) ») merges
   `src-tauri/updater.conf.json` into the Tauri configuration (`--config`): the build then also makes the signed update
   packages, and `tauri-action` uploads them to the release with `latest.json`. Without the secret, nothing is merged.
3. **Put the public key in the repository**: open `src-tauri/updater.conf.json` and set the value of
   `plugins.updater.pubkey` to the content of the public key file
   (`cat ~/.tauri/openflyover.key.pub`, one line; done in this repository, the file no longer holds a placeholder). The public key is not secret: commit it. The endpoint
   (`https://github.com/OpenFlyOver/openflyover/releases/latest/download/latest.json`) is already set. If you ever generate a new key,
   replace the secret and this value together, and release a version that users install by hand.
4. **Release a version** as described above (the five version fields, the changelog, a `v*` tag). The release then holds, besides the installers, the `.sig`
   signature files (next to the Windows installers, the `.AppImage`, and a `.app.tar.gz` on macOS: these are the update
   packages) and `latest.json`.
   **The first version that contains the updater cannot be reached from older ones** (they have no button): its users
   install it by hand once; later versions are offered from the button.

The release must be **published**: the endpoint is `releases/latest`, which ignores drafts and pre-releases.

### Trying it before announcing it

1. Build a version with the key, to install and keep as the « old » one:

   ```bash
   export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/openflyover.key)"
   export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='...'   # omit if the key has no password
   npm run tauri:build -- --config src-tauri/updater.conf.json
   ```

   Install it (the `.exe`, the `.dmg`, or run the AppImage), then raise the version in the three files, tag and push to
   publish a newer release from GitHub.
2. Start the old build, open the OpenFlyover menu › « À propos et mises à jour », press « Rechercher une mise à jour »: the new version and its notes show up;
   « Installer et redémarrer » asks, installs and restarts on the new version (check the version in the same window).

### Common errors

| What the line under the button says | Cause and fix |
|---|---|
| « Les mises à jour ne sont pas disponibles dans cette version de l'application. » | This build was made without `updater.conf.json` (no `TAURI_SIGNING_PRIVATE_KEY` secret when it was built). Create the secret, then release a new version. |
| « Échec : … signature … » | `pubkey` in `updater.conf.json` is not the public key of the private key in the secret (or still the placeholder): fix it, release again. Copies built with a wrong key cannot update: reinstall by hand. |
| « Échec : Could not fetch a valid release JSON from the remote » | No `latest.json` in the latest published release: the build ran without the key, the release is still a draft or a pre-release, or an upload failed (see the next row). |
| `latest.json` lacks a system (the other two update, one says up to date) | The three build jobs upload to the same `latest.json` at about the same time, so a job can overwrite another's entry. Re-run the build job of the missing system (*Re-run job*) and check the file in the release. |
| No `.sig` file among the release assets | The private key was not in the environment, or `createUpdaterArtifacts` was not merged: check the « Updater key (optional) » step of the run. |
| « Échec » on Linux after the download | Only the **AppImage** can update itself. A copy installed from the `.deb` has to be updated by installing the new `.deb`. |
| « GitHub est injoignable » | No network, a proxy or a firewall that blocks `github.com` (the check is made by the application itself, not by the web page). |

Unsigned installers (no Windows or Apple certificate, see above) still update through the button; the system may show
the same warnings as for a first install (SmartScreen on Windows, Gatekeeper on macOS).

### Privacy

The application contacts `github.com` (the release feed and, if you install, the update package) **only when you press
« Rechercher une mise à jour »**, and sends nothing but the usual request (no account, no identifier, no track or
project). The request is made by the Rust side of the application (updater plugin), so the web page's content security
policy needs no extra host. The same sentence is in « À propos et mises à jour » of the application and in
[`sources.md`](sources.md).
