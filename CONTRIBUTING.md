# Contributing

Thanks for helping out. For anything bigger than a small fix, please open an issue first.

## Dashboard

```bash
cd dashboard/sanctum
npm ci
npm test
npm start      # http://localhost:7777, prints the setup token
```

The tests use a stand-in for the OpenClaw command, so you don't need OpenClaw or an API key. Please add a test for every bug you fix.

Good to know:

- Plain JavaScript modules, no build step.
- The page's security policy blocks inline scripts and `onclick="…"` attributes. Use `addEventListener`.
- Pass text through `escapeHtml` before it goes into HTML.
- Every route needs `requireAuth`, except the login itself.

## Shell scripts

They have to run on Linux and macOS (Bash 3.2). Check them with [ShellCheck](https://www.shellcheck.net/):

```bash
shellcheck setup.sh scripts/*.sh dashboard/sanctum/install.sh
```

## Workspace template

Use the placeholders that `scripts/render-workspace.mjs` knows (such as `{{COMPANY}}`) instead of real names.

**Never commit personal data**: no real company details, keys, private links or files from your own workspace.
