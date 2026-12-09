# 03 · The HQ doors and keys

Most of the kit is a client of Socialize HQ, the house's own app at
`socialize.qa`. This chapter is the one place that lists each door, the
credential it takes, how long the kit waits and what comes back when it
fails. The calling examples are in the root [`README.md`](../../README.md).

## Outgoing: the app calls HQ

Every call sends `Authorization: Bearer <key>` and answers in JSON. The key is
the app's **hub key**, made in HQ under Settings, Telegram, Projects. HQ
identifies the client from the key, so an app reaches its own client's brain,
reviews and statement and no other's. The README names the key
`SOCIALIZE_NOTIFY_KEY` in its examples; the kit never reads an environment
variable, so an app may call it anything.

| Module and function | Door (default URL constant) | Method | Waits (default) |
|---|---|---|---|
| `notify.notify` | `https://socialize.qa/api/notify` (`HUB_URL`) | POST | 8 s |
| `brain.readBrain` | `https://socialize.qa/api/brain` (`BRAIN_URL`), `?branch=` | GET | 6 s |
| `reviews.readReviews` | `https://socialize.qa/api/reviews` (`REVIEWS_URL`) | GET | 10 s |
| `reviews.pressReview` | same | POST | 20 s |
| `search.pingGoogle` | `https://socialize.qa/api/search-ping` (`SEARCH_URL`) | POST | 15 s |
| `mail.readFates` | `https://socialize.qa/api/email-status` (`MAIL_URL`) | POST | 10 s |
| `ai.askViaHq` | `https://socialize.qa/api/ai` (`HQ_AI_URL`) | POST | 90 s |
| `ai.askClaudeViaHq` | `https://socialize.qa/api/ai/claude` (`HQ_CLAUDE_URL`) | POST | 90 s, or the ask's `timeoutMs` |
| `hiring.readCvFill` | through `askViaHq`, purpose "CV form fill" | POST | the config's `timeoutMs` (90 s); the ask tells HQ 30 s |
| `hiring.screenCandidate` | through `askViaHq`, purpose "CV screening" | POST | the config's `timeoutMs` (90 s); the ask tells HQ 60 s |
| `changelog.feed` | `https://socialize.qa/api/changelog` (default `hq`) | GET then POST | none (chapter 05) |

Every config also takes a `url` override (a test points it elsewhere) and a
`timeoutMs`, except `feed`, which takes `hq` and has no timeout.

`feed` uses a different credential: the project's own **changelog token**
(`CHANGELOG_TOKEN`), one per repository, which HQ stores only as a hash.

### How a failure comes back

- **No key:** `{ ok: false, error: "No hub key." }`; `askViaHq` returns `null`.
- **HQ answers something that is not JSON:** `{ ok: false, error: "HQ answered
  <status>." }`.
- **HQ answers a refusal:** `{ ok: false, error: <HQ's own words> }`, with the
  rest of HQ's body kept beside it where the module is built on `callHq`.
- **The line is lost or the wait runs out:** `{ ok: false, error: <message> }`.
  `askClaudeViaHq` also says whether the wait ran out (`timedOut`, true on a 504
  or an aborted wait) so the app can say which.

`notify`, `brain`, `reviews`, `search` and `mail` share one caller, `callHq` in
`src/hq.ts`, and one config shape, `HubConfig`. `ai` and `changelog` make their
own `fetch`; their messages match in wording, but the code is separate
(chapter 05).

### What HQ does on its side (as the kit's comments and README state it)

The kit cannot show these; they are HQ's behaviour, written down here so an
app's author knows what to expect.

- `notify`: HQ's one bot says the event in our team's topic and in the
  client's groups; guests and customers never get a Telegram message. HQ
  applies the card layout and its size limits, keeps a living card up to date
  for `follow: "update"`, adds the claim button and runs the escalation clock.
  An unknown `scope` is dropped and named in HQ's answer. A room that is missing
  comes back in `missing`.
- `askViaHq` and `askClaudeViaHq`: HQ answers only with the house's models,
  within the client's monthly cap, and books each call's cost against the
  client under `purpose`.
- `pingGoogle`: HQ pings only addresses on the app's own domain, and Google
  takes pings for `JobPosting` pages only. The whole house shares one daily
  allowance.
- `readFates`: HQ answers only for emails sent from the app's own domain.

## Incoming: HQ calls the app

An app that wants buttons or the monthly report exposes two routes. HQ's
settings hold each route's address (the callback) and a **callback secret**,
shown once when it is made. Both routes read the same way:

1. Read the body as raw text (`await request.text()`) before any JSON parsing:
   the signature is over those exact bytes.
2. Call `verifyPress(raw, request.headers, secret)` or
   `verifyAsk(raw, request.headers, secret)`.
3. The check requires header `x-socialize-signature: sha256=<64 hex>`, the
   HMAC-SHA256 of the raw body with the secret (compared in constant time), a
   fresh `x-socialize-timestamp` (seconds) and a fresh signed `at` field. Both
   clocks must be within `maxAgeSeconds`, 300 by default. A bad or missing
   signature, an old message, a body that is not an object of the expected
   shape: the result is `null`, so answer 401.

| Route | Reader | What HQ sends | What the app answers |
|---|---|---|---|
| The app's press callback (README: `app/api/socialize/press/route.ts`) | `verifyPress` | `{ id, action, payload, by, at }` | `PressAnswer` `{ ok, text? }` within 8 s; `ok: true` settles the card |
| `/api/hub/ask` on the callback's host (`ASK_PATH`) | `verifyAsk` | `{ id, question, payload, at }` | `AskAnswer` `{ ok: true, data }` or `{ ok: false, error }` within 20 s |

The 8 and 20 second limits are HQ's; the kit documents them and cannot enforce
them. Two rules for the app's side: make each press action safe to repeat (the
same event said in two rooms has a button in each), and answer a question with
aggregates only, never a guest's name, phone or email. The one question defined
today is `report.bookings` (`BOOKINGS_QUESTION`) with payload `{ month:
"YYYY-MM" }`; `askedMonth(payload)` validates it. The README names the callback
secret `SOCIALIZE_PRESS_SECRET` in one example and
`SOCIALIZE_HUB_CALLBACK_SECRET` in the other (chapter 05).

Tap's webhook is the third inbound door and uses a different proof: Tap signs
the key fields of a charge or refund with the merchant's secret key, and
`tap.verifyWebhook` recomputes it from the `hashstring` header (chapter 02).

## Other providers the kit calls directly

| Module | Provider | Credential (the README's example name) | Waits |
|---|---|---|---|
| `whatsapp` | Meta Graph API, `https://graph.facebook.com/<version>/<phoneNumberId>/messages` (default version is a constant in `whatsapp.ts`; `graphVersion` overrides it) | a system-user token (`META_SYSTEM_USER_TOKEN`) | 15 s |
| `telegram` | `https://api.telegram.org/bot<token>/sendMessage` and `getUpdates` | a bot token (`TELEGRAM_BOT_TOKEN`) | 8 s for `send`; none for `visibleChats` |
| `ai.askForJson` | OpenRouter, `https://openrouter.ai/api/v1/chat/completions` | an OpenRouter key (`OPENROUTER_API_KEY`) | 30 s per model tried |
| `cron` | Healthchecks.io, `https://hc-ping.com/<ping key>/<slug>` | the project's ping key (`HEALTHCHECKS_PING_KEY`) | 5 s per ping |
| `tap` | `https://api.tap.company/v2` | a secret key (`sk_test_…` is sandbox, `sk_live_…` is live; `tap.isTestKey` tells) | 20 s |

The README's rule for AI: a client's own app asks through HQ (`askViaHq`,
`askClaudeViaHq`) and holds no AI key; `askForJson` is for an app that holds
its own OpenRouter key.
