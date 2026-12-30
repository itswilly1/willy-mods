# willy-mods

Mods for [Claude Code](https://claude.com/claude-code): plugins whose hooks are a TypeScript module that can draw in Claude Code's own interface.

> Mods use Claude Code's function hooks, an early-access surface that may change between releases without notice. They were written and tested on Claude Code 2.1.319.

## Mods

| Mod | What it does |
| --- | --- |
| [`background-shells`](plugins/background-shells) | Shows a yellow, highlighter-style band above the prompt while shells or monitors run in the background, with how long each has been running. It hides itself when nothing runs and shows a short toast when one finishes. |
| [`screenshot-peek`](plugins/screenshot-peek) | Draws a small thumbnail under each call that writes a picture (`screencapture`, Chrome `--screenshot`, a script), with an `abrir` button that opens it full size and a `pasta` button that shows it selected in its folder in the Finder. Only pictures the call itself wrote count, not ones it merely names. A picture Claude reads gets just the two buttons, since Claude Code draws it itself, and a picture written and then read in the same run shows once. Thumbnails need a terminal that shows images (Ghostty, kitty, iTerm2 3.5+) and macOS (`sips`, `open`). |
| [`mac-app-runner`](plugins/mac-app-runner) | While a Mac app from Xcode's build products is open, a band above the prompt shows it, how long it has run and when a newer build is waiting, with `reabrir` (quit and open the new build) and `fechar` buttons. macOS. |
| [`icon-picker`](plugins/icon-picker) | `/icone` opens a pane of Nerd Font glyphs picked for the project, leaving out the ones your other projects under `~/Developer` already use and the ones your terminal font lacks (checked with Ghostty), and writes the pick to `.claude/icon`. A git project with no icon gets the first suggestion at session start, but only where git ignores that file. |
| [`end-go`](plugins/end-go) | Three skills you type: `/start` once per project (writes the `PLANO.md` with "Onde paramos", and a short `CLAUDE.md`; never the app's code), `/end` before closing a session (rewrites the project's "Onde paramos" with what was done, decided and is next, updates what the project's rules ask for, saves memories, stops what it started and commits; never pushes unless you ask) and `/go` at the start of the next one (reads that record, checks it against git, runs the quick tests and says the next step, then waits). |
| [`spinner-ptbr`](plugins/spinner-ptbr) | Portuguese spinner words ("Matutando…", "Garimpando…") and turn line ("✻ Garimpou por 1m 4s"). |
| [`marca-pergunta`](plugins/marca-pergunta) | Draws each question you typed in a soft yellow highlighter, so it stands out from Claude's replies. Messages from tasks, agents and teammates keep their usual look. |
| [`abre-pasta`](plugins/abre-pasta) | Under each reply that names a file or folder that exists (`~/…`, `/…` or relative to the project, in prose, a code span or a link), a `pasta <name>` button that opens that folder in the Finder with the file selected, one per folder, up to 4. Code blocks and URLs are left out. macOS (`open -R`). |
| [`painel-sessao`](plugins/painel-sessao) | `/sessao` opens a pane beside the chat with what this session did: the last build, tests, lint, type check and validate with ✔/✘, their counts and a `ver` for the output; the git branch, what has no commit and the session's commits; and three tabs, Arquivos (files created, edited or read, with `abrir`, `pasta` and a `diff` since the session started), Prints (pictures made or read, small on terminals that show images) and Links (addresses in the answers, opened in the browser). It keeps everything in the session's memory and writes nothing in the project. macOS. |
| [`openai-image`](plugins/openai-image) | A skill, not a mod: Claude generates and edits images through the OpenAI API with your own key, read from the macOS Keychain (item `openai-api-key`). It asks which quality you want, with the estimated cost, before each batch, and never overwrites a file. Python standard library only. macOS. |

The mods speak Brazilian Portuguese. Two bands at once:

```
   Garoa · Debug  aberto há 3m · build novo pronto   [ reabrir ] [ fechar ]
  1 shell em segundo plano · Build do projeto 3m    /tasks para ver
```

## MCP servers

These run in the Claude desktop app, not as plugins, so they are not in the marketplace.

| Server | What it does |
| --- | --- |
| [`imagens-openai`](mcp/imagens-openai) | A local stdio server that generates and edits images through the OpenAI API with your own key, read from the macOS Keychain (item `openai-api-key`). It returns a preview and the real cost, stops at a daily ceiling in US$, and hands back an id when an image takes more than 40 seconds. The folders it reads and writes are set in `src/environment.js`: change them to yours. Needs Node 20+ and macOS (`security`, `sips`). |

To install one, run `npm ci --omit=dev` in its folder and add it to `mcpServers` in `claude_desktop_config.json`, with the full path of `node` as `command` and the full path of `src/index.js` in `args`.

## Install

At the prompt of a terminal session, with the mod's name from the table:

```
/plugin install background-shells --marketplace itswilly1/willy-mods
```

Answer `y` to add the marketplace, then pick a scope (user is the first one). The mod is active right away.

From a shell:

```
claude plugin install background-shells --marketplace itswilly1/willy-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `itswilly1/willy-mods`, then Add plugin.

## Develop

Each mod lives in `plugins/<name>` and is listed in `.claude-plugin/marketplace.json`.

```
claude plugin validate plugins/<name>
claude plugin test plugins/<name>
```

## License

[MIT](LICENSE)
