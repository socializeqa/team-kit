# @socialize/team-kit

The shared runtime every Socialize app uses. This file holds the rules Codex follows when it reviews a pull request.

## Code Review Rules

Every app pins this kit, so a bug here reaches all of them. Flag only what would break an app, leak data or send something wrong.

- This repo is public. A real person's or company's name, phone, email, key or password anywhere (code, tests, comments, changelog) is P0.
- Configuration comes in as an argument; the kit never reads `process.env` itself. A new env read is P1.
- Sends never throw: they answer `{ ok, id?, error? }`. A send that can throw is P1.
- A removed or renamed export, or a changed function shape, without a major version bump is P1.
- A send that can fire twice on a retry is P1.
