# Wayfinder

Wayfinder runs research and drafting tasks inside a Windows distribution of ungoogled-chromium. It has a new-tab workspace, a side panel, and a separate tray agent. It does not need a cloud account.

## Run the browser

1. Extract the Windows x64 ZIP into a folder you control. Keep the folder together and run **Wayfinder.exe**. Starting `Engine\chrome.exe` directly skips the agent.
2. Select **Try an offline demo** to see a two-page task with scripted actions and sample data. No server is needed for the demo.
3. For your own tasks, start your local chat model server. In **Connect model**, choose a preset or enter a loopback API base. Select **Find models**, choose or type a chat model ID, then **Save settings**.

| Server | Preset base URL |
| --- | --- |
| LM Studio | `http://127.0.0.1:1234/v1` |
| Ollama | `http://127.0.0.1:11434/v1` |
| Another OpenAI-compatible server | For example, `http://127.0.0.1:8080/v1` |

The connection uses `GET /v1/models` for discovery and non-streaming `POST /v1/chat/completions` for decisions. If discovery is unavailable, enter the ID manually. A model must follow JSON instructions. Try a context window of at least 16K tokens for research. JSON mode falls back to an ordinary chat request on HTTP 400 or 422. You can also turn it off under **Advanced**. Localhost uses IPv4 by default. Use `[::1]` explicitly for an IPv6 server.

The optional bearer key stays in agent memory. Re-enter it after exiting the tray or restarting the agent. The configured model and endpoint apply to subsequent steps of all tasks. Use a trusted local model server that keeps inference on your machine.

## Give the agent a task

- **Research** — Add up to eight public HTTPS addresses under **Sources**. To start from a web search, enter the exact public terms under **Search**. Starting the task sends those terms to DuckDuckGo. A new search proposed by the model pauses for a decision. You can decline and continue with existing material.
- **Monitor** — Select **Watch a page**, provide one public page, set the interval, and give the agent enough hours and steps. Wayfinder compares the extracted text and asks the model for a report after the first change. Open **Sources** to inspect earlier and updated excerpts. A rotating banner or timestamp can count as a change.
- **Draft** — Describe the desired output. With no starting pages or query, the agent can work from the prompt alone. It can request research or hand a step back to you. It has no form submission, message sending, upload, payment, credential or purchase tool.
- **From a tab** — Right-click a public page or link to start from its URL. For dynamic pages, select text and use **Summarize selection locally in Wayfinder**. Review the included excerpt before running. The shortcut includes up to 3,600 characters.
- **Review** — Open **Activity** for the latest 200 events or **Sources** for saved text. Click a numbered citation to read the corresponding source. The result can be copied or exported to a local Markdown file. The export includes the source list and activity. Check its contents before sharing.

A useful first research task is to add `https://www.chromium.org/` as a starting page and ask “Summarize the Chromium browser project in three sentences. Cite the page and distinguish it from ChromiumOS.”

| Shortcut | Action |
| --- | --- |
| Ctrl+T | Open the task workspace in a new tab |
| Ctrl+Shift+Y | Open the side panel |
| Alt+N | Return to the task composer in the workspace |
| Ctrl+Enter | Start the composed task |

## Unattended work

The Windows tray application starts a bundled Node runtime. Closing the visible browser leaves the agent running. Double-click the tray icon or run Wayfinder.exe to open another window. Use **Stop agent and exit tray** to stop the worker. The browser windows remain available for ordinary browsing.

The computer must be awake, with the tray process and model server running for inference. Wayfinder does not install a system service, change sleep settings or register itself at login. Open it after a reboot to resume. Time limits use wall-clock time, including sleep and shutdown.

The queue runs one step at a time and rotates between ready tasks. The default budget is 120 steps and 24 hours. A task can start with up to 10,000 steps and 720 hours. **Limits** can be adjusted before starting. At a limit, explicitly extend the task to continue. A model decision, a page read, a scheduled check and a failed attempt each consume a step. Plan a baseline read plus one step per check and at least one more for the report.

A SQLite write-ahead log saves state before work and after each completed step. Interrupted reads and local decisions can be repeated. The agent records permission for a public search as spent before starting the request. If delivery is uncertain, it asks again. Interrupted tasks resume from their last checkpoint. Paused, cancelled and pending-review tasks retain their state. Transient failures have bounded retries after 5, 10, 20 and 40 seconds. A failure after that needs attention. A paused or cancelled task discards any late response.

## Privacy and limits

- Model endpoints are restricted to loopback. The agent UI talks to a random local port using a per-run token, exact host and extension origin. Other processes running as your Windows account may have access to profile files.
- The browser and task database live under `%LOCALAPPDATA%\Wayfinder`. The database stores prompts, drafts, URLs, extracted text, timestamps, configuration and task history in plaintext. Keep sensitive information out of tasks. Remove a paused, completed or cancelled task with its trash button. This is a logical deletion, without a guarantee of forensic erasure.
- The background reader fetches public HTTPS text by GET, without your cookies, login session or referrer. It validates IPv4 addresses at each redirect, then parses the response in a separate offline Chromium renderer. It does not execute page scripts. The model can follow an exact observed link by number. It cannot construct arbitrary outbound URLs from task text. Websites still see normal network requests including your IP. A GET can have effects on a badly designed site. Use public, non-sensitive URLs only. Avoid private links with embedded tokens.
- Authenticated pages, JavaScript-only sites, human verification, binary downloads, and PDFs are outside the automatic reader. It accepts HTML and plain text up to 4 MiB and keeps the first 60,000 extracted characters per page. Up to 32 sources per task and 100 saved tasks are supported. Ordinary browser tabs retain normal Chromium behavior.
- Results are model-generated. Missing or unknown references and a simple word-overlap check can surface review hints. They cannot establish factual accuracy. A source may change after it is saved.
- The portable release is unsigned and has no automatic updater. Review upstream security updates and rebuild from current, verified inputs. Existing profile data is independent of the installation directory. Avoid running two different distributions against the same profile.

## Build the portable Windows package

Use Windows x64 with PowerShell, the .NET Framework 4.x x64 compiler, `curl.exe` and `tar.exe`. Close any running Wayfinder windows and exit the tray before rebuilding in place. From the repository root run the following in PowerShell.

```powershell
.\wayfinder\build.ps1 -Package
```

The script verifies SHA-256 pins on the [Windows engine archive](https://github.com/ungoogled-software/ungoogled-chromium-windows/releases/tag/159.0.8154.58-1.1) and [Node 24.24.0 archive](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt). It compiles the tray launcher, generates application icons, and bundles the engine, runtime, UI, agent and license files under `build\Wayfinder`. The portable ZIP and its checksum are under `build`. No npm packages are required. Only the browser runtime and local agent ship. The user supplies the model.

The normal path uses the prebuilt upstream engine and ungoogled-chromium's `--custom-ntp` flag with a bundled Manifest V3 extension. This path does not recompile Chromium. Browser chrome and the taskbar may display the upstream Chromium name.

## Optional native engine

The fork also registers [a Windows-only patch](../patches/extra/ungoogled-chromium/wayfinder-workspace.patch) in `patches/series`. With `--wayfinder`, a native build routes `chrome://wayfinder/` and ordinary new tabs to the workspace. The patch leaves private profiles alone and defers to existing new-tab policies. It uses the normal extension loader. The native path requires a full Chromium toolchain and is separate from the tested portable package.

Follow the [pinned Windows packager prerequisites](https://github.com/ungoogled-software/ungoogled-chromium-windows/tree/159.0.8154.58-1.1#building) including Visual Studio with C++, the SDK, Python and the required modules. In a Developer Command Prompt use the matching packager tag and replace its ungoogled-chromium submodule checkout with the fork's branch. Both start at `a0d83e70ad876025e7727266318c9e8d23b98a3b` for Chromium 159.0.8154.58.

```bat
git clone --branch 159.0.8154.58-1.1 --recurse-submodules https://github.com/ungoogled-software/ungoogled-chromium-windows.git uc-win
cd uc-win
git -C ungoogled-chromium fetch https://github.com/MVB-1/ungoogled-chromium.git wayfinder
git -C ungoogled-chromium switch --detach FETCH_HEAD
python3 build.py
python3 package.py
```

Extract the resulting Windows distribution ZIP. From the fork root, pass the directory containing the newly compiled `chrome.exe` and its supporting files.

```powershell
.\wayfinder\build.ps1 -NativeEngine C:\path\to\extracted-engine -Package
```

This produces a separate `build\Wayfinder-native` directory. Only use that option with a matching patched engine.

## Test

After building the standard distribution, run the following commands from the repository root.

```powershell
.\build\Wayfinder\Runtime\node.exe --test wayfinder/tests/agent.test.mjs
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/browser.mjs
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/endurance.mjs
```

The unit tests cover model protocol, URL checks, command boundaries, retries, search authorization, cancellation, restart and persistence. The browser test runs the packaged engine in a temporary profile against a local model fixture, verifies cold launch, new tabs, sources and decline handling, and checks completion with the browser closed. The endurance test takes about two minutes. It restarts the runner, checks that an unchanged page stays pending, and verifies exactly one report after a simulated page changes. The tests do not use your browser profile or require a model download.
