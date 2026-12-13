# Wayfinder

Wayfinder combines an agent for your current tab with a tray agent for research and monitoring. Both use a local chat model in a Windows distribution of ungoogled-chromium. Neither requires a cloud account.

## Run the browser

1. Extract the Windows x64 ZIP into a folder you control. Keep the folder together and run **Wayfinder.exe**. Starting `Engine\chrome.exe` directly skips the agent.
2. Select **Try an offline demo** to see a two-page task with scripted actions and sample data. No server is needed for the demo.
3. Start a local model server. In **Connect model**, choose a preset or enter your loopback API base. Select **Find models**, then choose or type a **Model ID**. For Vision, choose a model that accepts pictures. If you prefer a separate vision model on the same server, put its ID in **Vision model**.
4. Click **Check vision**. Wayfinder generates a random four-digit picture and asks the model to read it. This check uses no browser page. If it fails, check the selected model, image support, vision projector and context size. Select **Save settings**. Text-only models work in **Text** mode.

| Server | Preset base URL |
| --- | --- |
| LM Studio | `http://127.0.0.1:1234/v1` |
| Ollama | `http://127.0.0.1:11434/v1` |
| Another OpenAI-compatible server | For example, `http://127.0.0.1:8080/v1` |

The connection uses `GET /v1/models` for discovery and non-streaming `POST /v1/chat/completions` for decisions. If discovery is unavailable, enter the ID manually. A model must follow JSON instructions. Try a context window of at least 16K tokens for research. JSON mode falls back to an ordinary chat request on HTTP 400 or 422. You can also turn it off under **Advanced**. Localhost uses IPv4 by default. Use `[::1]` explicitly for an IPv6 server.

The optional bearer key stays in agent memory. Re-enter it after exiting the tray or restarting the agent. The configured model and endpoint apply to subsequent steps of all tasks. Use a trusted local model server that keeps inference on your machine.

**Updating an existing installation** — Save any work in your tabs, close the Wayfinder windows and choose **Stop agent and exit tray** on the tray icon. Run the new **Wayfinder.exe**. Your model settings, browser profile and saved research stay in place. Live tab conversations end when you quit the browser.

## Put an agent to work in a browser tab

<img align="right" width="258" src="agent-panel.png" alt="Wayfinder agent on a local test site with Run in background enabled">

1. On a website or new tab, click the **Wayfinder** toolbar button or press **Ctrl+Shift+Y**. A new profile starts with the button pinned. If you cannot see it, pin Wayfinder in Chromium's Extensions menu or right-click the page and choose **Open Wayfinder agent**.
2. Leave **Vision** selected and describe the outcome, such as “Find out how many printed maps are in the East Room.” Press **Enter** to send. Use **Shift+Enter** for a new line. The model looks at the current screenshot and points at its next target. The panel shows the site, steps taken and result. **Text** is available for text-only models. The panel remembers your choice. A running task keeps its original mode when paused and resumed.
3. Leave **Run in background** checked to use another tab or app, close the panel, or minimize Wayfinder. Leave the task tab open. Reopen the panel on any tab to check progress. **Go to tab** returns to the task. **Stop** works from the other tab too. The toolbar badge shows the number of active tasks, an exclamation mark for attention, or a check for an unread result.
4. If you want the agent to work only while you watch, uncheck **Run in background** before sending. Leaving the tab, switching windows or closing the panel then pauses the run. Click, type or scroll on the controlled page to take over. **Pause** and **Resume** keep the goal and read the page again. **Stop** ends the run. Chromium also shows a debugging bar with its own cancel control.

The [extension service worker](ui/live-worker.mjs) owns the job independently of the panel. It uses [Chromium's debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger) on the chosen tab for mouse movement, clicks, wheel input, text insertion and a small set of keys. It does not use the desktop cursor, Windows keystroke injection, the clipboard or a remote debugging port. An [active debugger session](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle#chrome_118) keeps the worker running. The PC must stay awake and the tray and local inference server must stay available.

For background tasks, the driver can emulate focus inside the target renderer so the site can draw frames and receive input. The site may consider itself visible. This operation leaves your selected tab and Windows focus alone. The driver checks mouse delivery against a trusted page event or navigation and pauses on an unconfirmed click. Sites can still open dialogs or new windows of their own.

<br clear="right">

| What the agent encounters | What happens |
| --- | --- |
| A public site named in your prompt or a visible, ordinary link | The agent opens it automatically, including across sites. It follows new-tab links and can revisit the original tab. |
| Ordinary buttons, menus, tabs and other browsing controls | The agent clicks automatically, including on site-specific labels like “VIEW” and JavaScript controls. It reads the result before choosing its next step. |
| An explicit request to close a tab | Wayfinder resolves the target locally and closes it without another prompt. |
| Typing, submitting searches, changing selections or settings, or controls that may share existing form data | A review card explains the effect. **Allow once** permits that step only. **Decline** ends it without sending the proposed input. A site can read text as it is entered. |
| Recognized payments, sign-in, private links, sending, uploads or account changes | The agent asks you to handle the action yourself. |
| A timeout, changed target, suspended tab, dialog, manual takeover or lost connection | The run pauses. Check the page before resuming. Input already delivered cannot be undone. |

## Work across tabs

<img align="right" width="258" src="task-tabs.png" alt="The agent reads map prices in tab 2 while tab 1 stays visible">

From a new tab, try “Open example.org and summarize it.” Paste an exact public address for the most reliable result. You can also name a site such as Wikipedia. Wayfinder checks any homepage suggested by your model against your prompt. For web research without a starting site it can open the empty DuckDuckGo homepage. You review the search terms before typing. A new tab gives the agent a blank starting point. It cannot read your workspace or its drafts through the panel.

Links that open a new tab keep both pages in the same task. You can also ask to open a link in a new tab. The panel shows stable numbers. A green button identifies the tab under agent control. Click a number to visit that tab yourself. Send a follow-up from either page, such as “Go back to tab 1, expand the directory code and compare it with tab 2.”

| Example prompt | Effect |
| --- | --- |
| “Close this tab” | Closes the tab you are viewing. |
| “Close tab 2” | Closes the tab labeled 2 in this task. With no task group, it counts from the left of this window. |
| “Close the other tab” | Closes the other member of a two-tab group. |
| “Close the tabs you opened” | Keeps the original tab and closes the task’s remaining child tabs. |
| “Close browser tab 2” | Counts from the left of the current window, even inside a task group. |
| “Read the guide in a new tab, then close it” | Keeps the new tab open until the agent finishes and leaves the answer on the original tab. |

<br clear="right">

Standalone closes work without model inference. Save unsaved work first. If a name is ambiguous, use the number instead. The extension resolves [close instructions](ui/tab-commands.mjs) from your current prompt. Neither page content nor a model action can issue a close command. Vision sees task tab numbers and hosts. It takes a fresh screenshot when it switches between them. Text can include brief excerpts from other tabs in the same task. Unrelated tabs stay out of both requests.

Vision clicks links at the model's chosen coordinates. It can use Ctrl-click to open a regular link in another tab. When a click opens a tab, Wayfinder checks that Chromium attributes the navigation to the task's top frame and that the destination matches. A site may briefly select the new tab. In background mode Wayfinder returns to your previous selection if the new tab still has focus. Unverified popups, separate windows or unexpected changes of site can interrupt the task. Taking a task tab to another site yourself removes it from the group.

**Live tab limits.** Each task can have up to ten tabs in one window. Background runs pause after 120 steps or 24 hours. Foreground-only runs pause after 40 steps or 30 minutes. **Resume** grants another set of steps. Closing the last task tab or quitting Chromium ends live control. Conversation history and progress live in extension session memory, with up to 30 conversations. The **+** button clears the current conversation and group. Research tasks started from the workspace have separate, durable storage.

## What the model sees

Opening the panel shows the current title and address locally. A task starts when you send a prompt. Both modes use your prompt, recent conversation in the same mode, action history and task tabs. The new-tab workspace is a launch surface. Its saved tasks and settings stay out of the request.

**Vision** sends one bounded JPEG of the task viewport at a time as an OpenAI-compatible `image_url` data URL. It works with images and canvas interfaces. [The request builder](agent/vision.mjs) excludes page source, extracted text, controls, selectors, titles, URL paths and previous page excerpts. A server that rejects the image stops the visual task. Wayfinder never silently changes to Text.

[The driver](ui/tab-driver.mjs) captures only the attached tab, even while you use another app. The model returns a point on a 0–1000 scale. Wayfinder maps it to the viewport. If a click lands within five CSS pixels of the top or bottom edge of a single, high-contrast filled button, [the image processor](ui/vision-frame.mjs) can center the click vertically using only the screenshot. The driver checks the picture around the point again before acting. A moved target triggers a new observation before any click.

The browser still uses [local checks](ui/tab-view.mjs) to cover common filled fields, detect manual input, verify focus and block risky actions at the selected point. These checks do not choose click targets for the model. Images stay out of the task database and extension session storage. Visible personal data can remain in screenshots, including text in images, embedded frames and custom editors. Your server may log images. Use a trusted local server and avoid sensitive pages.

**Text** sends the title, site origin, up to 6,500 characters of visible text and up to 80 numbered controls. The agent skips form values and editable drafts. Text mode can select a control by number.

Both modes support ordinary HTTP and HTTPS tabs. Browser settings, extensions, private windows and other protected pages are excluded. Input checks run in the top frame. Embedded controls may be inaccessible. The model cannot run scripts, supply selectors or use desktop shortcuts. The agent uses the current site's login and cookies. Its [input policy](ui/live-policy.mjs) cannot guarantee what a website will do. Visual models can misread labels and miss small buttons. A site can attach unexpected actions to an ordinary click or key. Use trusted sites and check important results.

## Start research in the new-tab workspace

The separate tray agent uses text for saved research, monitoring and drafts. For an interactive page, open its tab and use **Vision** in the toolbar panel.

- **Research** — Start the prompt with “Open” and a public HTTPS address, or add up to eight public HTTPS addresses under **Sources**. The reader opens those addresses without a second prompt. To start from a web search, enter the exact public terms under **Search**. Starting the task sends those terms to DuckDuckGo. A new search proposed by the model pauses for a decision. You can decline and continue with existing material.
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

## Unattended workspace tasks

The Windows tray application starts a bundled Node runtime. Closing the visible browser leaves the agent running. Double-click the tray icon or run Wayfinder.exe to open another window. Use **Stop agent and exit tray** to stop the worker. The browser windows remain available for ordinary browsing.

The computer must be awake, with the tray process and model server running for inference. Wayfinder does not install a system service, change sleep settings or register itself at login. Open it after a reboot to resume. Time limits use wall-clock time, including sleep and shutdown.

The queue runs one step at a time and rotates between ready tasks. The default budget is 120 steps and 24 hours. A task can start with up to 10,000 steps and 720 hours. **Limits** can be adjusted before starting. At a limit, explicitly extend the task to continue. A model decision, a page read, a scheduled check and a failed attempt each consume a step. Plan a baseline read plus one step per check and at least one more for the report.

A SQLite write-ahead log saves state before work and after each completed step. Interrupted reads and local decisions can be repeated. The agent records permission for a public search as spent before starting the request. If delivery is uncertain, it asks again. Interrupted tasks resume from their last checkpoint. Paused, cancelled and pending-review tasks retain their state. Transient failures have bounded retries after 5, 10, 20 and 40 seconds. A failure after that needs attention. A paused or cancelled task discards any late response.

## Privacy and limits

- Model endpoints are restricted to loopback. The agent UI talks to a random local port using a per-run token, exact host and extension origin. Other processes running as your Windows account may have access to profile files.
- The browser and task database live under `%LOCALAPPDATA%\Wayfinder`. The database stores workspace prompts, drafts, URLs, extracted text, timestamps, configuration and task history in plaintext. Live tab observations are excluded from this database. Keep sensitive information out of tasks. Remove a paused, completed or cancelled workspace task with its trash button. This is a logical deletion, without a guarantee of forensic erasure.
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

For a new release, bump the version in `ui/manifest.json` and rename the worker entry file to `worker-<version>.js`. Update the manifest’s `background.service_worker` to match. A fresh entry URL prevents existing profiles from reusing cached click rules after an upgrade.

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
.\build\Wayfinder\Runtime\node.exe --test wayfinder/tests/*.test.mjs
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/browser.mjs
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/upgrade.mjs
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/upgrade.mjs --previous
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/upgrade.mjs --from-text
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/live-browser.mjs --long
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/live-browser.mjs --sites
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/live-browser.mjs --clicks
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/vision-browser.mjs --long
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/endurance.mjs
```

The unit tests cover model protocol, URL checks, command boundaries, retries, search authorization, cancellation, restart and persistence. The browser test runs the packaged engine in a temporary profile against a local model fixture, verifies cold launch, new tabs, sources and decline handling, and checks completion with the browser closed. The endurance test takes about two minutes. It restarts the runner, checks that an unchanged page stays pending, and verifies exactly one report after a simulated page changes. The tests do not use your browser profile or require a model download.

The upgrade test installs a previous-version extension fixture and checks the workspace, agent button and side panel on the first upgraded launch and a subsequent restart. The live test opens the Chromium side panel in another temporary profile. A synthetic site verifies trusted input, hidden tabs, minimization, closed-panel operation, completion notifications, private field exclusion, stale targets, handoff, Stop and manual takeover. The `--long` option inserts a 38-second model delay during the closed-panel test.

The `--sites` test maps two synthetic hostnames to a local HTTP server. It checks cross-site navigation, target and script-created tabs, switching back, background focus, requested closes and rejection of an unsolicited close. It also keeps an unrelated active tab out of the test model's context.

The `--clicks` test upgrades a disposable 1.2.0 profile with the tray connection still active, then gives the agent a single inventory question. It must click “VIEW”, reveal room choices and find the answer in another tab while minimized. The fixture also checks a same-tab script navigation, a native input button, a disguised profile change, a form submission and a destructive confirmation dialog. With `--real` or `--desktop`, only the inventory question runs.

The vision test uses the default panel mode and an isolated high-DPI profile. It decodes the outgoing JPEG to find a randomized canvas target, checks field masking and verifies trusted input while minimized. It also checks approvals, cancellation, moving targets, child tabs, switching between sites and a requested close while another tab stays selected. With `--long`, the panel closes during a 38-second model call and the agent must continue while minimized.

To run the browser tests with a real local model, use an unauthenticated loopback test server. Only synthetic data is used. Replace the model ID and API base below with values for that server. The Vision test requires image input. It checks a random four-digit sample, a canvas-only click and a choice among three buttons with identical captions.

```powershell
$env:WAYFINDER_TEST_BASE = 'http://127.0.0.1:1234/v1'
$env:WAYFINDER_TEST_MODEL = 'your-model-id'
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/vision-browser.mjs --real --desktop
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/live-browser.mjs --real
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/live-browser.mjs --real --sites
.\build\Wayfinder\Runtime\node.exe wayfinder/tests/live-browser.mjs --real --clicks --desktop
```

The `--desktop` option uses a separate Windows Chromium window. The default is headless. For the text navigation test, use `--desktop --navigation` in place of `--real` to verify the same Windows input sequence with a deterministic local test server.
