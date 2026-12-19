# ChatGPT Long Chat Saver

[![Tests](https://github.com/BlackDataDao/chatgpt-long-chat-saver/actions/workflows/test.yml/badge.svg)](https://github.com/BlackDataDao/chatgpt-long-chat-saver/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg)](./manifest.json)

Save a long ChatGPT conversation as an HTML, PDF, JSON, or Markdown archive with a clickable table of contents, embedded images, and charts. It is a Chrome / Edge Manifest V3 extension with no backend, no analytics, and no registration. It does not use a language model to rewrite the original text.

Version 2.0.0. Interface language: English.

## What's new in 2.0

- Earlier users can overwrite the old folder, click reload on the extensions page, then close and reopen the export workbench. Old JSON files can be imported directly. Check the preview and the export check at the end.
- HTML and print output redraw line, bar, scatter, and pie charts from readable chart data, with a matching value table. Styling and axes may differ from the original. Some complex charts show only the table. Interactive content cannot run in the print version.
- Articles, references, links, special tables, and code blocks are handled separately. References with a clear source mapping are clickable. Missing, statically simplified, and unverifiable content is listed by group at the end. The counts only reflect issues the program detected; they do not verify that external links open.
- The workbench has a "Capture charts not captured automatically" section. Pick a question/answer group, then select a region in the original chat in the same window, or choose a local screenshot. Press Esc to cancel. Selection temporarily reads the visible page; only the selection is kept in memory and embedded at the end of the group. Download again after adding a screenshot. Old warnings are not removed automatically.
- Saved JSON keeps the visible message content, timestamps, fetched media, and coverage records. It does not export account login data, hidden reasoning, or background logs. JSON does not include messages the server did not return or attachments that cannot be accessed.
- No formula library is loaded online, and the extension adds no new permissions. This version has not been tested end to end with a real account.

## Download

**[Download chatgpt-long-chat-saver-v2.0.0.zip](https://github.com/BlackDataDao/chatgpt-long-chat-saver/releases/download/v2.0.0/chatgpt-long-chat-saver-v2.0.0.zip)** (English UI, direct link, no account needed).
**[中文版下载 chatgpt-long-chat-saver-v2.0.0-zh.zip](https://github.com/BlackDataDao/chatgpt-long-chat-saver/releases/download/v2.0.0/chatgpt-long-chat-saver-v2.0.0-zh.zip)** (Chinese UI, with the Chinese install guide inside).

Unzip either file, then follow the installation steps below. All releases are on the [Releases page](https://github.com/BlackDataDao/chatgpt-long-chat-saver/releases).

## Screenshots

| Popup | Export workspace |
| --- | --- |
| ![Popup](screenshots/popup.png) | ![Export workspace](screenshots/workspace.png) |

## Installation (Windows / macOS / Linux)

1. Extract the ZIP fully to a local folder, e.g. `ChatGPT-Archive`. Do not select the ZIP itself.
2. Open `chrome://extensions` in Chrome, or `edge://extensions` in Edge.
3. Turn on "Developer mode".
4. Click "Load unpacked" and select the `ChatGPT-Archive` folder that contains `manifest.json`.
5. Pin the extension to the toolbar. This version is not published on the Chrome Web Store.

The native iPhone ChatGPT app cannot install Chrome extensions. Log in to the same account in a desktop browser instead.

## Exporting a complete conversation

1. Open the ChatGPT conversation you want to export (the URL contains `/c/`).
2. Click the extension icon to open the export workbench.
3. Check "Embed original images" and "Fetch historical visual charts", then click Start.
4. Do not close or switch the original chat during export. The extension reads the conversation messages, walks back through earlier history, then tries to download referenced images. The chart scan briefly scrolls the original chat and tries to restore the scroll position.
5. Review the message counts, pagination coverage, image counts, and known gaps.
6. Download the HTML (recommended for offline reading), the JSON (per-message original text plus embedded media), or the Markdown (text and references; images are referenced in the HTML). You can also open the print version, press Ctrl+P / Command+P, and choose "Save as PDF". Check the page breaks and wide tables before printing.
7. To use a ChatGPT export Skill created earlier, upload the JSON exported by this extension to a chat and ask the Skill to generate a PDF and HTML from that file. This avoids relying on the model to recall earlier messages from context.

## Table of contents and fidelity

- The HTML table of contents lists only user questions, in their original order. Each entry jumps to its question/answer pair. The added contents and counts do not change the original text.
- Text, Markdown headings, lists, code, tables, and parsable citation links are preserved in order. In HTML, print, and Markdown output, each question and the consecutive assistant replies that follow share one number; replies are merged. The body and the contents do not show timestamps. The export check is placed at the end. JSON keeps each message and its original timestamp for proofreading.
- Common LaTeX display formulas in assistant answers are converted to MathML with the bundled KaTeX. Complex or unsupported formulas keep their source and show a note.
- The main data source is the web session data API of the logged-in page, supporting both the newer paginated format and the older message-tree format. The older format restores order by following parent pointers along the current branch. These are internal, unpublished ChatGPT web APIs with no stability guarantee; the structure may change.
- Original image files are embedded when they can be fetched. Failures are marked. Rendered PNG / SVG / Canvas charts use static capture, so the image may reflect the current rendering theme. Charts are not redrawn in this case.
- Some interactive components, iframes, lazily rendered charts, expired or no-longer-accessible attachments, images not loaded on the page, and cross-origin images blocked by the browser may not be retrievable. Static SVG/Canvas capture depends on the current ChatGPT page DOM. Scan coverage and missing items are recorded in the document. Text completeness must not be treated as media completeness.
- If the direct API read fails, the extension does not silently fall back to exporting only on-screen text. It reports the error clearly. You can import an official `conversations.json` or similar conversation JSON, pick a chat, and generate an archive. Importing JSON alone does not download historical media.
- PDF is rendered natively by Chrome / Edge printing. Original media in HTML is embedded as data; there are no external CDN dependencies.
- This version does not keep arbitrary non-image binary attachments. The attachment name and a resource marker remain in place. Internal references that cannot be parsed from the original are kept as text in the JSON.

## Privacy and permissions

The extension declares only `activeTab` and `scripting`. It has no permanent access to all websites, cookies, debugger, history, or download management. Scripts run only when the user acts on an eligible ChatGPT conversation page. Current login credentials are used only inside the original tab for same-origin requests; they are not exported, cached, or sent to third parties. Image downloads use only restricted signed URLs for resources referenced by the conversation; no authentication data is sent to other origins. Exported files stay local, and the user saves or uploads them. HTML and code in the original text are not executed.

## Testing and limitations

- Node logic tests pass: 2,000 simulated messages, branches, start/end detection, TOC anchors, missing-image notices, de-duplication, pagination structure, simulated image download, no credential written to results, and changed-conversation detection.
- JavaScript syntax checks and Manifest JSON validation pass.
- `tests/smoke.cjs` is a real-browser smoke test and needs Playwright and Chromium. The delivery environment lacked the Chromium binary, so this test has not been run. It has not been verified on a real logged-in ChatGPT conversation, especially web page versions, chart capture, and API compatibility.
- Suggested acceptance test after installing: pick a conversation with old messages, images, data tables, formulas, and interactive charts. Check the first and last messages, count the messages against the actual conversation, click through the TOC, inspect the media, then print to PDF. If something is incomplete, send the workbench messages and a description of the page structure to the developer. Never upload account tokens or cookies.

## Open-source dependencies and references

- KaTeX 0.16.47, MIT. Browser entry used to output MathML. License: `vendor/KaTeX-LICENSE.txt`.
- Marked 17.0.5, MIT, bundled locally. License: `vendor/marked-LICENSE.md`.
- Chrome Extensions Scripting API: https://developer.chrome.com/docs/extensions/reference/api/scripting
- References for the public ChatGPT conversation pagination structure and media resource endpoints: https://github.com/yesooner/chatgpt-conversation-export-extension and https://github.com/brianjlacy/export-chatgpt

## 1.2.1 chart printing fix

For inline SVG in replies, the extension first reuses a uniquely matching web SVG snapshot in the same message. Otherwise it tries to convert static elements, simple array loops, and coordinate calculations into an offline vector graphic. Graphics it cannot handle show a notice in place; the original markup remains in code blocks and JSON. To re-import an older JSON, the file must contain the complete original graphic markup. Old PDFs are not changed automatically.

## 1.2.2 statistics and score display

The HTML and print versions turn common number-plus-label grids into a statistics bar, and turn simple scores in data loops into static score bars. Markdown keeps the text and numbers. Complex expressions may show only a missing-content notice; the original text stays in the JSON.
