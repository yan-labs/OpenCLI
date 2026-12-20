# Browser Bridge Setup

> **⚠️ Important**: Browser commands reuse your Chrome login session. You must be logged into the target website in Chrome before running commands.

OpenCLI connects to your browser through a lightweight **Browser Bridge** Chrome Extension + micro-daemon (zero config, auto-start).

## Extension Installation

### Method 1: Chrome Web Store (Recommended)

Install **OpenCLI** from the [Chrome Web Store](https://chromewebstore.google.com/detail/opencli/ildkmabpimmkaediidaifkhjpohdnifk).

### Method 2: Download Pre-built Release

1. Go to the GitHub [Releases page](https://github.com/jackwener/opencli/releases) and download the latest `opencli-extension-v{version}.zip`.
2. Unzip the file and open `chrome://extensions`, enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the unzipped folder.

### Method 3: Load Unpacked Source (For Developers)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` directory from the repository.

## Verification

That's it! The daemon auto-starts when you run any browser command. No tokens, no manual configuration.

```bash
opencli doctor            # Check extension + daemon connectivity
```

## Task groups and sessions

Choose the Chrome identity with `profile list`. Open one group per task and identity, then use a distinct session for each tab in its dedicated window.

```sh
opencli profile list
export OPENCLI_PROFILE=work
export OPENCLI_GROUP=work-research
opencli browser group open "$OPENCLI_GROUP"
opencli browser --session overview open https://example.com/
opencli browser --session details tab new https://example.org/
opencli browser --session overview tab list
opencli browser --session details get title
opencli browser --session details close
opencli browser --session overview close
opencli browser group close "$OPENCLI_GROUP"
```

`open`, `tab new`, and `tab list` expose the session's target ID. Use `--tab <targetId>` or `tab select <targetId>` with the session that owns the target. The group stays open between commands. If `group close` returns `group_has_tabs`, use the listed sessions or numeric Chrome tab IDs to close the remaining pages and retry. Popups that Chrome cannot move into the group window still count.

To attach to a tab you opened manually, use `opencli browser --session <session> bind` outside a task group. The attachment lasts until you unbind or the tab closes.

## Native Chrome management

Use Chrome APIs to manage ordinary browser tabs, groups and windows:

```bash
opencli browser chrome describe
opencli browser chrome describe tabs.group
opencli browser chrome call tabs.query '[{}]'
opencli browser chrome call tabs.group '[{"tabIds":[123,456]}]'
opencli browser chrome call tabGroups.update '[789,{"title":"Research","color":"blue"}]'
opencli browser chrome call tabs.ungroup '[[123,456]]'
```

Replace the example IDs with **numeric Chrome IDs** returned by the native queries, not the `targetId` strings used by page commands. Arguments are a JSON array of positional arguments. The success envelope contains native Chrome values in `data`; methods returning nothing return `null`.

`describe` lists the supported browser-management methods. For a method it returns its signature, availability, current permissions and official reference URL. These commands use the selected `--profile` and do not attach a page. Native creation (`tabs.create`, `tabs.duplicate`, and `windows.create`) requires `OPENCLI_GROUP`. Chrome puts the pages in the task window when it can. `windows.create` returns the destination window. Close native-created pages before closing the group. Mutations affecting an active OpenCLI session or its managed group return `managed_resource_conflict`.

## API discovery

```bash
opencli browser group open "$OPENCLI_GROUP"  # Use the profile and group settings above.
opencli browser --session research open https://example.com
opencli browser --session research network --static
# Follow a returned request key to inspect its captured response:
opencli browser --session research network --detail '<key>'
opencli browser --session research close
opencli browser group close "$OPENCLI_GROUP"
```

`network` summarizes captured API requests; `--static` also parses loaded JavaScript with an AST scanner. Each candidate includes method, URL, parameter names and evidence (`network`, `static`, or `network+static`). Script locations and request keys link back to the evidence. Unresolved expressions appear as `EXPR`; they are not guessed into observed routes.

Static candidates are not executed. The agent decides which endpoints to investigate, writes a normal JS adapter, and runs it with the existing CLI. There is no draft store or activation workflow.

Limits are explicit: up to 20 document scripts, 2 MiB per script, a 2 MiB combined inline-script budget, and a 10-second timeout per external script. External scripts are fetched through Node without browser credentials. Imports, workers, alias/data-flow resolution and scripts not present in the current document are not crawled. The report includes parse/fetch errors, omitted scripts and `analysisComplete` for this bounded scan; it does not claim complete site coverage. A drained network buffer falls back to the session cache, with `networkSource` and `networkSavedAt` identifying cached evidence.

### Real-browser regression test

After building the CLI and extension, use Chrome for Testing or Chromium:

```bash
OPENCLI_P0_E2E=1 CHROME_PATH=/path/to/chrome npx vitest run tests/e2e/browser-p0-chrome.test.ts
```

The test uses a temporary Chrome profile and an installation copy with a separate port. It covers native group operations, discovery/cache, and the existing Node/browser JS adapter contracts.

## How It Works

```
┌─────────────┐     WebSocket      ┌──────────────┐     Chrome API     ┌─────────┐
│  opencli    │ ◄──────────────► │  micro-daemon │ ◄──────────────► │  Chrome  │
│  (Node.js)  │    localhost:19825  │  (auto-start) │    Extension       │ Browser  │
└─────────────┘                    └──────────────┘                    └─────────┘
```

The daemon manages the WebSocket connection between your CLI commands and the Chrome extension. The extension executes JavaScript in the context of web pages, with access to the logged-in session.

## Daemon Lifecycle

The daemon auto-starts on first browser command and stays alive persistently.

```bash
opencli daemon stop      # Graceful shutdown
```

The daemon is persistent — it stays alive until you explicitly stop it (`opencli daemon stop`) or uninstall the package.

## Running OpenCLI from a remote machine

If you need to run `opencli` on a remote server (CI runner, agent host) but keep the browser session on your local machine, see [Remote Orchestration](/guide/remote-orchestration). It walks through the SSH reverse-tunnel pattern so the daemon never leaves localhost.


### Native input and hidden pages

Native click, key, hover, double-click and drag actions require the target page
to report `document.visibilityState === 'visible'`. If Chrome reports a hidden
page (for example a background tab or a minimized/occluded window), OpenCLI
returns `COMMAND_EXEC` before dispatching native input. Visibility-check failures
also stop the action. Select the intended tab and restore/uncover its window,
then retry. OpenCLI does not automatically focus the window or replay a blocked
native action through synthetic DOM events. Visibility is a precondition, not a
verification that the application completed the requested action.
