# Contributing

Thanks for your interest in improving ChatGPT Long Chat Saver.

## Development setup

No build step or dependencies are needed. Load the folder as an unpacked extension:

1. Open `chrome://extensions` (or `edge://extensions`) and turn on Developer mode.
2. Click **Load unpacked** and select this folder.
3. After each change, click the reload icon on the extension card.

## Running tests

```sh
npm test
```

This runs syntax checks on the extension scripts and the Node logic tests in `tests/`. The browser smoke test `tests/smoke.cjs` needs Playwright and Chromium and is not part of `npm test`.

## Guidelines

- Keep changes small and focused. One pull request should address one problem.
- Add or update a test when you change export logic (`core.js`) or the parsing rules.
- Do not add external network dependencies or new extension permissions without discussing it in an issue first. The extension currently requests only `activeTab` and `scripting`.
- Do not commit account data, tokens, cookies, or real private conversations. Use synthetic fixtures in tests.
- ChatGPT's page structure and web APIs are not public and change without notice. If a fix depends on a page selector or endpoint, say so in the pull request and describe how you verified it.

## Reporting bugs

Open an issue using the bug report template. Include the export type, the browser version, and the workbench message if there is one.
