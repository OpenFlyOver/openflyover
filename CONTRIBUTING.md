# Contributing to OpenFlyover

Thank you for helping. Bug reports, ideas, translations and pull requests are all welcome.

## Before you start

- Read [`VISION.md`](VISION.md): a change says which of its promises it serves.
- Read the [conventions](#conventions) below, then [`ARCHITECTURE.md`](ARCHITECTURE.md) for the
  code you touch.
- The [developer handbook](docs/handbook/index.html) explains the setup, the commands, the recipes (add a setting, a
  translation key, a data source…) and the path « From an issue to a pull request ».
- For a security problem, do not open an issue: follow [`SECURITY.md`](SECURITY.md).
- Be kind: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) applies everywhere in the project.

## Set up

Node 24 (`.nvmrc`) and, for the desktop application only, Rust and the Tauri prerequisites.

```
npm ci
npm run dev        # the website on http://127.0.0.1:5173
npm run tauri:dev  # the desktop application
```

On the development machines, Node 24 may not be on the default path:

- **WSL**: run `source ~/.nvm/nvm.sh && nvm use 24` before `npm`.
- **Windows**: Node 24 installed with fnm may not be in the PATH. Run `fnm use 24` before `npm`, or prepend the fnm
  installation folder of Node 24 to PATH.

## Before you push

```
npm run typecheck
npm run lint
npm run format   # lays the code out (oxfmt, .oxfmtrc.json); CI runs format:check
npx vitest run --maxWorkers=1
npm run build
```

The CI runs the same checks on each pull request, plus `cargo test` when `src-tauri/` changes.

## Conventions

- Two targets, both always working: the hosted static website (no application server, no Node at run time) and the desktop application (Tauri); disk access and storage go through the common interface of `src/platform` (browser / Tauri).
- No API key and no paid service: open sources only, cached, with their terms of use respected.
- Strict TypeScript, with `import type` and no `enum`.
- Interface in French, English, Spanish, Italian and German (`src/i18n`, see "Internationalisation" in [`docs/architecture/interface.md`](docs/architecture/interface.md#internationalisation)): no text in the code, every string goes through `t('domain.key')` and has a message in each language.
- Visual identity in [`src/ui/theme.css`](src/ui/theme.css). Styling in Tailwind utilities (shared `@utility` classes in `src/ui/utilities.css`), interactive components on HeroUI behind the wrappers of `src/ui/primitives/` (screens never import `@heroui/react`): see "Primitives" and "Styling" in [`docs/architecture/interface.md`](docs/architecture/interface.md).
- Open, keyless sources only; any new source goes into `src/terrain/sources.ts` and `docs/sources.md`.
- The documentation (README, `ARCHITECTURE.md`, `docs/`) is written in English; interface labels quoted from the app stay in French.
- Types, lint and tests green before each commit, one commit per feature (`npm run typecheck`, `npm run lint`, `npx vitest run --maxWorkers=1`).

## Pull requests

- One pull request per change, small enough to read. Say why, what changes for the person using the app, and how to
  test it by hand (the template asks for it).
- Commit messages and pull request titles follow the history: `type(scope): what changes, in plain words`, in English
  (`fix(export): the render queue preset overrides the project format`). Pull requests are squash-merged.
- Every visible change gets a line in [`CHANGELOG.md`](CHANGELOG.md).
- Every interface text goes through `t('domain.key')`, with a message in the five languages (`src/i18n/`).
- An exported film must stay the same frame for frame unless the change is about the film itself: say so in the
  pull request when it changes.

## Reporting a bug or asking for a feature

Use the issue forms: they ask for the version, the system and the steps. The « Diagnostic » report (« Réglages ›
Diagnostic › Afficher le rapport ») helps a lot with export and display problems; it holds no position nor track name.
