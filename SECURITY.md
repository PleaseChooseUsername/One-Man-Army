# Security policy

## Reporting a problem

Please don't open a public issue. Use **Security → Report a vulnerability** on this repository's GitHub page. Describe what you found and how to reproduce it. Only the latest version gets fixes.

## What the dashboard protects, and what it doesn't

- It listens on `127.0.0.1` only. For remote access use an SSH tunnel or Tailscale, not an open port.
- Login needs a password and a one-time code. Creating the account needs the setup token from the server log.
- Ten wrong attempts block an address for 15 minutes.
- Whoever is logged in can read your workspace, run scheduled jobs and stop sessions.
- The OpenClaw gateway token gives access to the task API (`/api/agent/…`), and to OpenClaw itself. Treat it like a password.

The agents run with your user's rights. The rules in `workspace/` are instructions to a language model, not technical barriers. The security notes for the agents themselves are in [workspace/SECURITY.md](workspace/SECURITY.md).
