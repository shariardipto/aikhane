# AiKhane

**সব AI, এইখানে** (every AI, right here). A ChatGPT-style chat service for Bangladesh. A hidden router sends each message to a
pool of LLM providers, fails over when one is busy, and enforces each plan's token allowance
(a 5-hour limit and a weekly limit, Claude style). See [Plans and usage](#plans-and-usage).

**Status:** core API ✅ · admin panel ✅ · web chat app ✅ · Telegram bot next.

## What's in the repo

| Path | What it is |
|---|---|
| `apps/api` | Public app API: [Hono](https://hono.dev) on Cloudflare Workers. Auth, chat streaming, conversations, usage |
| `apps/web` | The chat app people use: React + Vite, Kismet-inspired design, English + বাংলা, light + dark |
| `apps/admin` | Hidden admin panel: React UI + its own Worker API, one deployment on its own domain |
| `apps/vscode` | The AiKhane extension for VS Code, Cursor, Windsurf and VSCodium: the Code workspace in the editor. See [VS Code extension](#vs-code-extension) |
| `packages/core` | Router, key pools, failover, cooldowns, usage windows, encryption. Plain TypeScript, no runtime ties |
| `packages/server` | Server code shared by the API and admin: auth, request setup, plans, usage, key store, audit log |
| `packages/db` | Prisma schema, migrations, seed, and CLI scripts (`key:add`, `provider:models`, `admin:create`) |
| `packages/shared` | Types shared by the API and every app (web, mobile, desktop, extension) |

## Run it locally

You need Node 22+, pnpm and Docker.

```bash
pnpm install
pnpm env:init        # creates .env and the .dev.vars files with fresh secrets
pnpm db:up           # Postgres in Docker on localhost:5544
pnpm db:migrate      # create the tables
# put your email in .env as ADMIN_EMAIL: that's the default admin
pnpm db:seed         # plans, the five empty categories (Fast, Smart, Expert, Guest, Vision) and the default admin
                     # (created while there's no admin yet; its password is printed once)

# three terminals:
pnpm dev             # chat API on http://localhost:8787
pnpm dev:web         # chat app on http://localhost:5173 (forwards /api to :8787)
pnpm dev:admin       # admin panel on http://localhost:5174
```

**Code style:** Prettier (`.prettierrc.json`: 160 characters a line, otherwise its defaults). `pnpm format` formats
the code, `pnpm format:check` lists files that differ. Docs, YAML, migrations, generated files and `infra/` are left
as written (`.prettierignore`).

## Chat app

Open http://localhost:5173 for the chat (the home page), or http://localhost:5173/about for the intro page. Visitors can chat
right away as guests (no sign-up). Replies need a connected provider and at least one model assigned to
**Fast** (and **Guest** for guests): see [Providers and models](#providers-and-models).

| Address | Page |
|---|---|
| `/`, `/c/:id` | The chat app, the home page for everyone, guests too (a new chat, a saved chat). A new chat has everything in the middle: the art, a greeting by time of day with the first name (guests: "Every AI, right here." and "no sign-up needed"), the message box, and Write / Learn / Code / Plan buttons that put an example in the box; the box docks at the bottom from the first message. The logo and **New chat** lead here; signing out lands here as a guest. The old `/chat` redirects here |
| Chat list | The sidebar lists chats under **Pinned**, Today, Yesterday and Earlier. Hovering a chat shows **Pin** and **…**; **…** opens Pin/Unpin, Rename and Delete (on phones **…** is always shown). Pinning keeps the chat's date (`conversation.pinnedAt`; pinned chats come first in `GET /api/conversations`; `PATCH /api/conversations/:id { pinned }`) |
| Search chats | **Search chats** in the sidebar, or Ctrl+K (⌘K): titles and message text of your own chats in Chat and Code (English, Bangla and Banglish; case doesn't matter; % and _ match literally). Recent chats before you type; each result shows the newest matching message with your words in red; ↑↓, Enter, Esc. Opening a result jumps to that message and marks it. `GET /api/conversations/search?q=` (2–100 characters, 20 results), backed by trigram indexes on `message.content` and `conversation.title`. Guests and incognito chats have nothing saved to search |
| `/about` | The intro page: features, plans (read live from the Plans you set), privacy, FAQ. Never names AI models. Linked as **About AiKhane** in the guest sidebar and in the account menu under **Learn more ›** (with Terms, Privacy and Refund; a flyout on computers, in place on phones); `/home` redirects here |
| `/code`, `/code/:id` | The Code workspace, for everyone (guests too): its own chats, coding suggestions, Fast / Smart / Expert as in Chat plus the **Code** effort (Max). A code chat opened at `/c/…` moves to `/code/…` |
| `/incognito` | An incognito chat (signed-in users, Chat only), opened from the ghost button in the Chat header: the whole window with only × to leave (it asks first when there are messages). Nothing is saved: the tab keeps the chat and sends it along like a guest's, attached files are deleted right after each reply, Create image is off, usage still counts. Request logs mark these rows **Incognito** |
| `/support` | How to reach you (email, WhatsApp, Facebook: whatever you filled in on the admin Support page) and a contact form |
| `/terms`, `/privacy`, `/refund` | Terms of Service, Privacy Policy, Refund Policy (English, written to match how the app works). The contact line comes from **Payment setup → Support contact** |
| `/upgrade` | Plans and payment |
| `/settings`, `/settings/account`, `/settings/usage` | **General** (language, theme, default model for new chats, legal links), **Account** (name, password, sign out of all devices, delete all chats), **Usage** (5-hour and weekly bars, the pace forecast, this week by model, Upgrade / Downgrade) |

| Screen | What it does |
|---|---|
| Chat | Streaming answers (red block cursor), stop, retry, copy, code blocks with copy. While waiting: "Thinking…" / "Reasoning…" / "Searching the web…" / "Making your picture…", then "Thinking complete" above the answer. What a model thinks is never sent to the app |
| + menu | By device (touch decides, and it switches live): **computers** get *Add images or files* (Ctrl+U), *Create image*, *Web search*; **phones and tablets** get *Images* (gallery), *Camera*, *Files*, *Create image*, *Web search*. The tools stay on (✓, shown as a pill) until turned off. Guests see only the attachment options, and choosing one asks them to sign up. The server is the same for every device. See [Chat tools](#chat-tools-create-image-and-web-search) |
| Files | The + menu, paste or drag-and-drop, several at once: images, PDF, Word, Excel, PowerPoint, text and code, video, audio, zip… Each uploads as it's added (photos are shrunk first) and shows as a chip until sent; sent files show in the message and download on click. The app never shows the limits: the API refuses a file with a reason and the app says so kindly. Guests can't attach anything (the options ask them to sign up, and the API refuses images or files from a guest). See [File attachments](#file-attachments) |
| Files from chats | Ask for a file ("make my CV as a PDF", an Excel sheet, a CSV, "ফাইল"…) and the reply carries a real file, like ChatGPT, Gemini and Claude: a card where the file sits in the reply ("Writing…" → "Making the file…" → name, type, size and **Download**). PDF, Word, Excel, CSV, Markdown, text, JSON, HTML and code files; no PowerPoint (the model offers a PDF or Word file). The file's text counts as reply tokens (no separate limit). Saved chats keep the files like attachments (15 days, then deleted) and show them again when reopened; in incognito they live only in the tab and are gone when it closes. Guests get the contents as text to copy and a sign-up note. **Copy** leaves file contents out. See [Files from chats](#files-from-chats) |
| Sidebar | **Chat \| Code** switch at the top (Code shows a lock when the plan doesn't include it); chats of that workspace grouped Today / Yesterday / Earlier, rename, delete. At the bottom, the name and plan open a menu: Settings, Usage, Upgrade plan, Support, Sign out. Guests get Sign up / Sign in and the English / বাংলা switch there |
| Model menu | In the message box: **Fast, Smart, Expert** (automatic: the router picks the upstream model). Locked ones show "Sign up free" or "Upgrade". New chats start with the user's default model (Settings → General) when they've picked one |
| Code workspace | Open to every plan and to guests. Its own chats (`mode: CODE`) and its own remembered effort. The effort menu has **Fast, Smart, Expert** (same plan rules, pools and multipliers as Chat) and **Code**: Max only, shown locked with "Max only" to everyone else, and "Not available yet" while no model is assigned to Coding. Max users start on Code. Every effort gets coding instructions here (`CODE_WORKSPACE_PROMPT`). + menu: attachments and Web search, no Create image. Chat never shows Code |
| Sign up / Sign in / Phone | Email + password, then a BD phone OTP. Guest chats are not saved; signing up starts saving |
| Upgrade | Plan cards → pay (your bKash/Nagad/bank/QR details from Payment setup) → TrxID → "waiting for review" card, plus payment history. Cheaper plans say "Downgrade to …": bought during a pass, they start when it ends (the pay step says the date). Users on the top plan see no Upgrade prompts; Settings → Usage has **Downgrade** for paid plans (cheaper plans with their start date, or Free, which needs nothing) and shows a pass waiting to start ("Then Plus from …") |
| Settings | General / Account / Usage tabs (above). Language and default model follow a signed-in user to every device; theme stays per device |
| Support | The channels you set on the admin Support page, and a contact form (5 messages per person per day) that lands in the admin Support inbox |
| Feedback and bugs | **Feedback** in the account menu and on the About page (a 1–5 rating, idea / something I like / a problem / something else, a message); **👍 / 👎** under every saved reply (👎 offers a reason); **Report a bug** with the flag under any reply or in a chat's ••• menu (what went wrong, details, and "Include this conversation", ticked by default). Guests too; 10 a day per person, 30 per network. See [Feedback and bug reports](#feedback-and-bug-reports) |

Design: bone paper + charcoal, one signal red, sharp corners, hairlines; Instrument Serif headlines (gray line + italic line),
Pixel Operator HB (CC0, bundled in `apps/web/src/assets/fonts`) for labels at 16px and numbers at 32/48px (its native grid, so it stays crisp), JetBrains Mono for code, Hanken Grotesk body, Hind Siliguri / Tiro Bangla for Bangla, pixel-art icons drawn in code.

## Admin panel

Open http://localhost:5174 and sign in with the default admin (`ADMIN_EMAIL` and the password `pnpm db:seed` printed).
More admins: `pnpm admin:create <email>` (prints a password), or turn on **Admin access** for a user in Users. Lost the
password: `pnpm admin:create <email> --reset-password`.

| Page | What you do there |
|---|---|
| Dashboard | The command centre: system status and alerts, tokens and capacity, providers and models (each connection on its own), users and plans, activity heatmap and peaks, system health, and finance (revenue, provider cost, profit per plan, forecast, expenses). Date ranges, comparison with the previous period, filters and CSV export. See [Dashboard and analytics](#dashboard-and-analytics) |
| Providers & keys | ~70 chat providers from the FreeLLMAPI list, filtered Free / Both / Paid / No key needed. **Add key** (paste many, or import `.env` / JSON / CSV / text), **Connect without a key** for keyless ones, or a custom OpenAI-compatible endpoint. Every key is its own connection ("OpenRouter 1", "OpenRouter 2"…) with its own status, model count, sync, test, weight and daily cap |
| Models | Category board (Fast, Smart, Expert, Coding, Guest, Vision) with order and remove; every discovered model under **Not in use** / **In use** with provider, connections, access, tier, context, speed, reliability, intelligence, guardrails, score and status, and one-click category buttons. Expand a model for per-connection health and a **Test** button |
| Plans | Price, pass length, **weekly allowance** (the 5-hour limit is worked out from it: weekly ÷ 7 ÷ 24 × 5), what users see of their usage (Percent, Tokens, Both or None, with a live preview from the plan's own limits), messages per minute, priority, and **Access**: which efforts (Fast, Smart, Expert, Code effort), Read images, Attach files, web searches and pictures per day. The Visitors card sets the guest allowance |
| Support | Your support channels (email, WhatsApp, Facebook, contact form on/off) and the inbox: open / closed, private notes, close and reopen. The sidebar shows how many are open |
| Feedback | Feedback and Bug reports (new / seen / planned / fixed / won't fix, private notes; a bug report opens to the request behind the reply, each provider attempt, and the conversation when included) and Reply ratings (👍 / 👎 per effort and model, the reasons, the latest 👎). The sidebar shows how many are new |
| Users | Search and filter by status; **Add user** (email + password, made up and shown once if left empty; optional verified phone and plan). The ⋯ menu on each user: give a plan (with the bKash/Nagad/bank payment; it replaces their current plan from now, and Free ends their pass), reset usage, edit details (name, email, phone, verified flags), set a new password (signs them out), sign out everywhere, deactivate / reactivate (can't sign in, nothing deleted), ban for a policy violation (reason, 1/7/30 days or until lifted; a timed ban lifts itself), delete (type the email to confirm; chats, files and sign-ins go, passes/payments/logs stay by id). Admin accounts are protected: turn off admin access first. Every action is in the Audit log |
| Payments | Payment history: approve or reject submitted transaction IDs. Approving starts the pass now for an upgrade or a first pass; a cheaper plan (or the same plan again) bought during a pass starts when that pass ends (`passStartFor`), and the approval says when. Record a refund you sent back, optionally ending the pass |
| Payment setup | Your bKash / Nagad / Rocket numbers (personal or merchant), bank details, Bangla QR image, SSLCommerz store details (saved for later), notice and support contact. Live preview of what users see |
| Request logs / Audit log | Every message sent, and every change an admin made |

Security: the panel only allows sign-in (no sign-up, no password reset), refuses non-admins,
blocks cross-site requests, and uses its own login cookie. In production, also put its domain
behind Cloudflare Access.

Try it (Git Bash):

```bash
curl -c jar -H "Origin: http://localhost:3000" -H "content-type: application/json" \
  -X POST localhost:8787/api/auth/sign-up/email \
  -d '{"email":"me@example.com","password":"a-long-password","name":"Me"}'

curl -N -b jar -H "Origin: http://localhost:3000" -H "content-type: application/json" \
  -X POST localhost:8787/api/chat -d '{"modelId":"fast","content":"Hello"}'
```

Locally, phone verification is off (`REQUIRE_PHONE_VERIFICATION=false`) and OTP codes are
printed in the `pnpm dev` terminal instead of being sent by SMS.

## Dashboard and analytics

The admin panel opens on the dashboard. Every number comes from real records; where something isn't
known (a provider that doesn't publish its limits, a paid model without a price) the dashboard says so
instead of guessing.

**What's recorded for each message** (`request_log`, no message text): the plan the person was on, the
mode they picked and the pool that answered, provider, connection, model, tokens in/out (marked when
estimated), what it cost us at the provider (from the provider's reported charge or its price list; free
models cost nothing; a paid model with no price is "unknown", never counted as free), timing, images and the
error kind. Every call to a provider is in `request_attempt`, including the failed ones before a key
answered, so rate limits, timeouts and refused keys can be counted per connection. Rate-limit headers from
providers' replies are kept per connection (`quota_snapshot`); OpenRouter and DeepSeek balances are
checked hourly. All of this is written after the reply has finished streaming, so chats aren't slowed down.

**History survives deletions.** Logs, passes and payments refer to users, connections and providers by
id only. A deleted account keeps its usage and payments (by id; a database trigger clears the payer's phone
number); deleted connections keep their names in `archived_connection`.

**Summaries.** `usage_hourly`, `attempt_hourly`, `user_day` and `platform_daily` are rebuilt from the
raw logs (`packages/server/src/services/analytics`): every 5 minutes by the API Worker's cron, and by the
dashboard itself when they're more than a minute old. Raw logs are kept 180 days (setting
`analytics.retentionDays`); the summaries keep the totals for good. Tested with 1 million messages:
a 30-day tab loads in 1–3 seconds; the 5-minute refresh takes under a second.

**Definitions.** Days are Dhaka days (midnight UTC+6). *Online now*: sent a message in the last 5 minutes.
*Active*: sent at least one message in the day / 7 days / 30 days (guests counted separately). *Free*:
registered without an active pass. *Session*: messages less than 30 minutes apart. *Success rate*: answered ÷
(answered + failed), cancelled messages left out. *Capacity* adds up only the same unit and window
(requests / tokens / USD credit; day / month / balance), counts connections marked "same account" once and
never adds per-minute limits; enter a connection's quota on its provider page (**Edit** a key).

**Money.** Revenue is taka, provider costs are dollars. The USD→BDT rate is fetched once a day from a free
service (ExchangeRate-API, falling back to the fawazahmed0 currency API) and each day's costs use that
day's rate. *Cash collected* = payments approved in the range minus refunds; *revenue earned* spreads each
pass's price over its days (a pass bought on the 28th mostly counts next month). *Estimated profit* =
earned − provider cost − other expenses (entered on the Finance tab). Estimates, not accounting figures.

**Alerts** (`alert` table) open and resolve themselves: providers failing, keys rejected, all connections
resting, a mode with no working model, quotas or balances running low, success rate dropping, traffic or
cost far above the same hour on the previous 7 days, a person with many failures or very heavy use,
payments waiting over 12 hours, scheduled jobs stopped, a slow database, a stale exchange rate and messages
on unpriced models. Open, unseen warnings show as a badge on **Dashboard** in the menu.

**Locally**, wrangler doesn't run cron triggers; the dashboard refreshes the summaries when it loads. To run
the jobs by hand: `pnpm --filter @repo/api exec wrangler dev --test-scheduled`, then
`curl "localhost:8787/__scheduled?cron=*/5+*+*+*+*"` (or `30+21+*+*+*` for the daily one).

## Providers and models

Nothing is assigned out of the box: you connect providers, and you decide which models answer.

1. **Connect.** Admin → Providers & keys. The catalog (`apps/admin/shared/catalog.ts`) lists the chat
   providers from FreeLLMAPI, each marked **Free** (free models or tier only), **Both**, **Paid**, and
   whether it needs a key. Keyless ones (LLM7, OVH AI Endpoints, Kilo, AI Horde) have **Connect without a
   key**. Add as many keys per provider as you like; each becomes its own connection.
2. **Discover.** Adding a key (or connecting) reads that connection's `/models` list right away, and
   **Sync** does it again. **Every hour** the API Worker's cron syncs every enabled provider on its own
   (`hourlyProviderSync`): new models wait under Not in use, a model no key lists any more is marked
   missing (a dashboard alert fires if it's assigned to a category), and keys marked Invalid are checked
   again with the same no-quota check as the Test button, coming back when the provider accepts them.
   (Locally, `wrangler dev` doesn't run crons by itself; trigger one as described in the dev notes.)
   Only chat models are kept: embeddings, speech, image and video generators and
   Pollinations' community wrappers are left out, using the provider's own labels where it has them. Each
   connection remembers which models it can serve, so a key whose account can't use a model isn't sent there.
3. **Assign.** Admin → Models. New models wait under **Not in use**. Click a category to add a model; the
   same model can sit in several. Order inside a category is the order the router tries them.

| Category | Who it answers |
|---|---|
| Fast, Smart, Expert | What users pick in the app. The router tries the assigned models top to bottom and fails over, also when a model connects but sends back nothing (its thinking isn't shown and its tokens aren't charged; Request logs show it as a failed attempt) |
| Coding | The **Code effort** only (picked in the Code workspace, Max plan by default). Fast, Smart and Expert keep their own pools in the Code workspace; Chat never uses Coding. With images the Coding models can't read, a Vision model reads them into text first (exact text, code and errors) and a Coding model answers; Request logs show it as "Images read by …" |
| Guest | Guests. They see "Fast"; this pool answers them. Turn the Guest model off to let guests use Fast instead |
| Vision | Messages with images, when the chosen category has no model that reads images |

**Bangla and Banglish.** Each category's model list has a **Bangla** switch per model. Messages in Bangla
script, or in Banglish ("ami kal ki korbo"), go only to the models switched on; English uses all of them. A
short follow-up ("ok", "thanks") keeps the conversation's language; "bangla te bolo" / "in English" ask
outright (`detectLanguage` in `packages/core/src/language.ts`). Without a Bangla model that can answer, the
usual models answer.
- **Style rule:** Bangla replies are told to write natural, everyday Bangladeshi Bangla; Banglish is answered in Banglish.
- **Broken-text guard:** a Bangla / Banglish reply is held for its first 160 characters and checked (other
  scripts such as Chinese or Devanagari, accented Latin letters, broken vowel signs, English letters inside a
  Bangla word). If it's broken and another Bangla model is left, that model answers instead; the user never sees
  it. Every Bangla reply is also checked in full (`request_log.banglaBroken`).
- **Two-step** (per category, "How Bangla is answered"): a model *not* marked Bangla works out the answer in
  English (the user sees "Thinking…"), then a Bangla model writes it from that draft, keeping formatting, code,
  numbers, links and [n] sources. Both calls count against the user's allowance and costs; the log row's
  `draftProviderId` / `draftUpstreamModel` / `draftInputTokens` / `draftOutputTokens` say who drafted. Pictures
  and "who are you" questions are always answered directly. If no thinker gives a draft, the Bangla models
  answer directly.
- **Admin:** the category page shows each model's Bangla record (replies, broken, switched away, drafts; last
  30 days) and a **Bangla test** that asks every model the same 3 questions (2 Bangla, 1 Banglish) and flags
  broken answers. Request logs mark Bangla / Banglish messages, two-step drafts and broken replies.

Each fact on the Models page says where it came from: **provider** (its `/models` data), **catalog**
(FreeLLMAPI's mid-2026 list: tier, intelligence and speed ranks), **est.** (worked out from the name) or
**measured** (real chats in the last 24 hours: time to first word, success rate). Nothing is made up; a
value nobody reports shows "—". The score is the average of the parts that exist (at least two).

How failures count: a 401 (or a 403 that says the key is bad) takes the key out of the pool. A 403 for
one model, a 404 or a 410 (retired model) only marks that connection unavailable for that model. On a
keyless connection, "a key is required" also counts against the model, not the connection.

The CLI still works for bulk keys (`pnpm key:add <providerId> <label> <key>` or `--file keys.txt`);
press **Sync** on the provider afterwards so its models are discovered.

Keys are encrypted with `ENCRYPTION_KEY` (AES-256-GCM). **Back that key up.** If you lose
it, every stored key has to be added again.

## Plans and usage

Usage is counted in **weighted tokens**: a message's input + output tokens × its effort's multiplier
(Fast 1×, Smart 2×, Expert 3×, Code 4×; set on each model's page). Every plan has a **weekly allowance**,
and a **5-hour limit** that spreads it evenly over the week: weekly ÷ 7 days ÷ 24 hours × 5 hours = weekly ÷ 33.6
(1,000 a week → 30 per 5 hours). Both windows work like
Claude's: one starts with the first message after the last one ended and resets at a fixed time.

- A message is checked against both windows, then its estimate is **reserved** under a per-user lock (so
  several tabs at once can't go past the limit), and the real amount is **settled** when the reply ends.
  Nothing is charged when no model could answer.
- The `done` event carries the new usage, so the bars move at once. What users see (percent, tokens or
  both) is the plan's **Users see** setting; the API leaves token numbers out when the plan shows percent only.
- Defaults: Visitors 100K, Free 150K, Plus 1.5M, Pro 4M, Max 10M per week; Max ৳1,999. Changes apply to
  the next message. Web searches and pictures stay separate daily counts (Plans → Access, or Chat tools).
- The engine is `packages/core/src/limits.ts` (windows, multipliers, `planLimitsFromWeekly`) and
  `packages/server/src/services/usage.ts` (reserve / settle). Request logs show `effort`, `multiplier`
  and `weightedTokens` per message.

## File attachments

People attach files to a message the way they would in any AI chat app. The backend enforces the
limits; the apps never show them.

| Setting (API Worker vars) | Default | |
|---|---|---|
| `ATTACHMENT_MAX_FILES` | 10 | Files per message, all kinds together |
| `ATTACHMENT_MAX_BYTES` | 5242880 (5 MB) | Per file |
| `ATTACHMENT_RETENTION_DAYS` | 15 | Files are deleted after this |

**Upload.** `POST /api/attachments` checks the size, works out the real type from the file's bytes (a renamed
file is judged by what it is; programs such as `.exe` are refused), and counts the message's files under a
lock so parallel uploads can't go past the limit. The chat request checks the count again.

**What models get** (`packages/server/src/services/attachments.ts`, `apps/api/src/routes/chat.ts`):
- Images (PNG, JPEG, WebP, GIF) go to models that can see them (the category's own, else the Vision pool).
- PDF, Word (`.docx`, old `.doc` approximately), Excel, PowerPoint, OpenDocument, RTF, text and code are read
  as text once, at upload, and included with the message, trimmed to fit the model.
- A zip gives its list of files. Video, audio, other archives and image formats models can't open are
  mentioned by name only.
- Nothing about a file fails a message: when a model can't use something (no image-reading model, a scanned
  PDF with no text, a video), the reply still comes, and a `notice` event tells the app what was skipped.
- Files from the last few messages stay in context, so follow-up questions work.

**Storage.** Cloudflare R2, binding `FILES` in `apps/api/wrangler.jsonc` (`wrangler dev` simulates it locally):
the file at `u/<userId>/<attachmentId>`, its text at the same key + `.txt`. Only the owner can download.
Files go after 15 days: an R2 lifecycle rule in production, plus the API Worker's daily job (which also
deletes the database rows); deleting a conversation deletes its files at once. Before deploying:

```bash
wrangler r2 bucket create aikhane-files
wrangler r2 bucket lifecycle add aikhane-files expire-after-15-days --expire-days 15
```

Reading PDFs needs more CPU time than the Workers Free plan allows; use the Workers Paid plan.

## Chat tools: Create image and Web search

Set up on the admin **Chat tools** page (keys are encrypted with `ENCRYPTION_KEY` and never sent back; each
card has a **Test** button that makes one real call). Signed-in users get a daily allowance per plan (Free 3 pictures
and 10 searches, Plus 10/30, Pro 25/100, Max 50/200 by default; counts restart at midnight in Dhaka; 0 = "Upgrade").
Guests are asked to sign up. While a tool isn't set up it's hidden from users (admins see "Set up in admin").

- **Create image** (`tool: "image"` on `POST /api/chat`, `apps/api/src/routes/image.ts`): Cloudflare Workers AI,
  FLUX.1 schnell by default (~140 pictures a day free); the admin can switch to Cloudflare's other own models: FLUX.2
  klein 4B (~85), FLUX.2 klein 9B, FLUX.2 dev, Leonardo Phoenix and Lucid Origin (better, but only 3–7 free a day). They
  share the account's 10,000 free neurons a day. Needs the account ID and an API token with the Workers AI
  permission (Read and Edit). Bangla descriptions are first put into English by the chosen mode's model. Every request is checked by
  **Llama Guard 3** on the same account; refused ones get a friendly "can't make that picture". The picture is saved
  like an attached file on the reply (R2, deleted after 15 days) and streamed as an `image` event.
- **Web search** (`tool: "search"`): no paid search API. Sources, in order: **your own SearXNG server**
  (VPS), a **Hugging Face backup** (a free Gradio Space running a small ddgs search app that answers like SearXNG),
  then **Wikipedia** (free, no key); Tavily is optional. Each server has its own key in `X-AiKhane-Key` (no key: 404).
  The first that answers wins; a server that just failed rests for 2 minutes; the 5-minute job checks both servers at
  once (and keeps the free Space awake); the dashboard alerts when your server is down 10+ minutes (critical when the
  backup is down too). Setup:
  [infra/search/README.md](infra/search/README.md). The message (plus the previous question for short follow-ups)
  is searched with strict SafeSearch, adult sites are dropped, the pages go into the model's instructions with
  "cite as [1]", and the app shows them under the reply (`sources` event, saved on the message). If no source
  answers, the reply still comes, with a notice saying it didn't search.
- Usage is in Request logs (`tool` and `toolSource` columns: which source answered) and on the dashboard's Activity tab.

### Files from chats

- **When:** `wantsFile` (`packages/core/src/file-output.ts`) spots messages asking for a file (formats by name,
  "file"/"document" with a making verb, Banglish and Bangla). Only those carry the file instructions (they cost tokens).
- **How the model makes one:** it writes the file's full contents between `<aikhane-file name="NAME.EXT">` and
  `</aikhane-file>` (`FILE_OUTPUT_PROMPT`); the extension sets the type. Documents (.pdf, .docx) are written in
  Markdown, spreadsheets (.xlsx) as CSV. The parser (`parseFileBlocks` in `packages/shared/src/files.ts`) is shared
  by the API and the app, so the app shows a card where each block sits while the text streams.
- **Building** (`packages/server/src/services/file-output.ts`, after the reply, up to 5 files):
  - **PDF:** the Markdown becomes a print page (Noto Sans / Noto Sans Bengali, so Bangla is drawn correctly) and
    **Cloudflare Browser Run** prints it (`POST /accounts/{id}/browser-run/pdf`) with the Create image account ID
    and API token. The token needs **Browser Run – Edit** besides Workers AI. Free Cloudflare accounts get 10 browser
    minutes a day. If the PDF can't be made (no permission, limit, outage), a Word file is made instead and the
    card says so (`note: "pdf_fallback"`; the reason is logged as "files: PDF failed").
  - **Word:** `docx` from the Markdown (headings, lists, tables, code, quotes; Bangla in Nirmala UI).
  - **Excel:** `write-excel-file` from the CSV (numbers stay numbers).
  - **CSV** (with a BOM so Excel reads Bangla), **Markdown, text, JSON, HTML, XML, SVG and code** as written.
- **Saved chats:** stored like attachments on the reply (R2 `u/<userId>/<id>`, `expiresAt` from the plan's
  retention, deleted with the chat) and streamed as `file` events (`{ name, attachment, note? }`) before `done`.
  Reopened chats match each block to its stored file by name (a .pdf block with a .docx file is the fallback).
  Earlier replies' files aren't sent to the model again: their contents are already in the reply's text.
- **Incognito:** the file is sent once in the `file` event (`inline`: base64) and never stored; the tab keeps it in
  memory and releases it when incognito closes.
- **Guests:** `FILE_TEXT_PROMPT` (contents as text to copy, no links) and a `files_signup` notice; no files are built.
- **Tokens:** the file's text is part of the reply, so it counts toward the user's limits like any reply.

## Token saver

Every message re-sends earlier messages and files, which is where most input tokens go in long chats. The token
saver trims that, with no AI call, in one place (`conversationWith` in `apps/api/src/routes/chat.ts`, the rules in
`packages/core/src/optimizer.ts`), so it covers Chat and Code, every effort, guests, every plan and provider.

- **Modes** (Dashboard → Tokens & capacity → Token saver; `setting` key `tokenSaver`, read with a 30-second cache):
  **Off**; **Measure only** (the default: every message is sent as before, and what On would send is measured);
  **On** (the trimmed request is sent).
- **What it trims:**
  - Earlier messages beyond each effort's budget (defaults: Fast 6K, Smart 12K, Expert 20K, Code 24K, Guest 4K,
    Vision 8K tokens). The newest 4 always stay whole; the first that doesn't fit is shortened (with its question).
  - The text of files attached earlier (default 4K tokens, newest first). A file the message names keeps its text.
  - Earlier versions of files the AI made (`<aikhane-file>` blocks) become one line; the newest version stays.
  - Formatting that only costs tokens: \r\n, zero-width spaces, whitespace-only lines, runs of blank lines.
    Never fenced code, indentation, a line's own spaces, or Bangla joiners (ZWJ / ZWNJ).
- **On also:** puts the fixed instructions first and the changing ones (file instructions, the "who are you"
  brief, search results) last, so providers that cache a prompt's start can reuse it.
- **Summaries** (On only, switchable): when older messages drop off a saved chat, a Fast model adds them to the
  chat's running summary (`conversation.summary`, at most 120 words) after the reply. It goes into the
  instructions of the next messages. It isn't charged to the user; its tokens are on the request row
  (`summaryInputTokens` / `summaryOutputTokens`).
- **Measured, not assumed:** each request row has `optimizerMode`, `promptTokensBefore` / `promptTokensAfter`
  (estimates, characters ÷ 4), `historyDropped`, `optimizeMs`, and `cachedTokens` when the provider reports
  cached input. It never sends more than the original, and if it fails the full request is sent.
- **Admin only:** users never see savings.

Replies render math (KaTeX, loaded only for replies that have it): `$…$`, `\(…\)`, `\[…\]`, and `$…# AiKhane

**সব AI, এইখানে** (every AI, right here). A ChatGPT-style chat service for Bangladesh. A hidden router sends each message to a
pool of LLM providers, fails over when one is busy, and enforces each plan's token allowance
(a 5-hour limit and a weekly limit, Claude style). See [Plans and usage](#plans-and-usage).

**Status:** core API ✅ · admin panel ✅ · web chat app ✅ · Telegram bot next.

## What's in the repo

| Path | What it is |
|---|---|
| `apps/api` | Public app API: [Hono](https://hono.dev) on Cloudflare Workers. Auth, chat streaming, conversations, usage |
| `apps/web` | The chat app people use: React + Vite, Kismet-inspired design, English + বাংলা, light + dark |
| `apps/admin` | Hidden admin panel: React UI + its own Worker API, one deployment on its own domain |
| `apps/vscode` | The AiKhane extension for VS Code, Cursor, Windsurf and VSCodium: the Code workspace in the editor. See [VS Code extension](#vs-code-extension) |
| `packages/core` | Router, key pools, failover, cooldowns, usage windows, encryption. Plain TypeScript, no runtime ties |
| `packages/server` | Server code shared by the API and admin: auth, request setup, plans, usage, key store, audit log |
| `packages/db` | Prisma schema, migrations, seed, and CLI scripts (`key:add`, `provider:models`, `admin:create`) |
| `packages/shared` | Types shared by the API and every app (web, mobile, desktop, extension) |

## Run it locally

You need Node 22+, pnpm and Docker.

```bash
pnpm install
pnpm env:init        # creates .env and the .dev.vars files with fresh secrets
pnpm db:up           # Postgres in Docker on localhost:5544
pnpm db:migrate      # create the tables
# put your email in .env as ADMIN_EMAIL: that's the default admin
pnpm db:seed         # plans, the five empty categories (Fast, Smart, Expert, Guest, Vision) and the default admin
                     # (created while there's no admin yet; its password is printed once)

# three terminals:
pnpm dev             # chat API on http://localhost:8787
pnpm dev:web         # chat app on http://localhost:5173 (forwards /api to :8787)
pnpm dev:admin       # admin panel on http://localhost:5174
```

**Code style:** Prettier (`.prettierrc.json`: 160 characters a line, otherwise its defaults). `pnpm format` formats
the code, `pnpm format:check` lists files that differ. Docs, YAML, migrations, generated files and `infra/` are left
as written (`.prettierignore`).

## Chat app

Open http://localhost:5173 for the chat (the home page), or http://localhost:5173/about for the intro page. Visitors can chat
right away as guests (no sign-up). Replies need a connected provider and at least one model assigned to
**Fast** (and **Guest** for guests): see [Providers and models](#providers-and-models).

| Address | Page |
|---|---|
| `/`, `/c/:id` | The chat app, the home page for everyone, guests too (a new chat, a saved chat). A new chat has everything in the middle: the art, a greeting by time of day with the first name (guests: "Every AI, right here." and "no sign-up needed"), the message box, and Write / Learn / Code / Plan buttons that put an example in the box; the box docks at the bottom from the first message. The logo and **New chat** lead here; signing out lands here as a guest. The old `/chat` redirects here |
| `/about` | The intro page: features, plans (read live from the Plans you set), privacy, FAQ. Never names AI models. Linked as **About AiKhane** in the guest sidebar and in the account menu under **Learn more ›** (with Terms, Privacy and Refund; a flyout on computers, in place on phones); `/home` redirects here |
| `/code`, `/code/:id` | The Code workspace, for everyone (guests too): its own chats, coding suggestions, Fast / Smart / Expert as in Chat plus the **Code** effort (Max). A code chat opened at `/c/…` moves to `/code/…` |
| `/incognito` | An incognito chat (signed-in users, Chat only), opened from the ghost button in the Chat header: the whole window with only × to leave (it asks first when there are messages). Nothing is saved: the tab keeps the chat and sends it along like a guest's, attached files are deleted right after each reply, Create image is off, usage still counts. Request logs mark these rows **Incognito** |
| `/support` | How to reach you (email, WhatsApp, Facebook: whatever you filled in on the admin Support page) and a contact form |
| `/terms`, `/privacy`, `/refund` | Terms of Service, Privacy Policy, Refund Policy (English, written to match how the app works). The contact line comes from **Payment setup → Support contact** |
| `/upgrade` | Plans and payment |
| `/settings`, `/settings/account`, `/settings/usage` | **General** (language, theme, default model for new chats, legal links), **Account** (name, password, sign out of all devices, delete all chats), **Usage** (5-hour and weekly bars, the pace forecast, this week by model, Upgrade / Downgrade) |

| Screen | What it does |
|---|---|
| Chat | Streaming answers (red block cursor), stop, retry, copy, code blocks with copy. While waiting: "Thinking…" / "Reasoning…" / "Searching the web…" / "Making your picture…", then "Thinking complete" above the answer. What a model thinks is never sent to the app |
| + menu | By device (touch decides, and it switches live): **computers** get *Add images or files* (Ctrl+U), *Create image*, *Web search*; **phones and tablets** get *Images* (gallery), *Camera*, *Files*, *Create image*, *Web search*. The tools stay on (✓, shown as a pill) until turned off. Guests see only the attachment options, and choosing one asks them to sign up. The server is the same for every device. See [Chat tools](#chat-tools-create-image-and-web-search) |
| Files | The + menu, paste or drag-and-drop, several at once: images, PDF, Word, Excel, PowerPoint, text and code, video, audio, zip… Each uploads as it's added (photos are shrunk first) and shows as a chip until sent; sent files show in the message and download on click. The app never shows the limits: the API refuses a file with a reason and the app says so kindly. Guests can't attach anything (the options ask them to sign up, and the API refuses images or files from a guest). See [File attachments](#file-attachments) |
| Files from chats | Ask for a file ("make my CV as a PDF", an Excel sheet, a CSV, "ফাইল"…) and the reply carries a real file, like ChatGPT, Gemini and Claude: a card where the file sits in the reply ("Writing…" → "Making the file…" → name, type, size and **Download**). PDF, Word, Excel, CSV, Markdown, text, JSON, HTML and code files; no PowerPoint (the model offers a PDF or Word file). The file's text counts as reply tokens (no separate limit). Saved chats keep the files like attachments (15 days, then deleted) and show them again when reopened; in incognito they live only in the tab and are gone when it closes. Guests get the contents as text to copy and a sign-up note. **Copy** leaves file contents out. See [Files from chats](#files-from-chats) |
| Sidebar | **Chat \| Code** switch at the top (Code shows a lock when the plan doesn't include it); chats of that workspace grouped Today / Yesterday / Earlier, rename, delete. At the bottom, the name and plan open a menu: Settings, Usage, Upgrade plan, Support, Sign out. Guests get Sign up / Sign in and the English / বাংলা switch there |
| Model menu | In the message box: **Fast, Smart, Expert** (automatic: the router picks the upstream model). Locked ones show "Sign up free" or "Upgrade". New chats start with the user's default model (Settings → General) when they've picked one |
| Code workspace | Open to every plan and to guests. Its own chats (`mode: CODE`) and its own remembered effort. The effort menu has **Fast, Smart, Expert** (same plan rules, pools and multipliers as Chat) and **Code**: Max only, shown locked with "Max only" to everyone else, and "Not available yet" while no model is assigned to Coding. Max users start on Code. Every effort gets coding instructions here (`CODE_WORKSPACE_PROMPT`). + menu: attachments and Web search, no Create image. Chat never shows Code |
| Sign up / Sign in / Phone | Email + password, then a BD phone OTP. Guest chats are not saved; signing up starts saving |
| Upgrade | Plan cards → pay (your bKash/Nagad/bank/QR details from Payment setup) → TrxID → "waiting for review" card, plus payment history. Cheaper plans say "Downgrade to …": bought during a pass, they start when it ends (the pay step says the date). Users on the top plan see no Upgrade prompts; Settings → Usage has **Downgrade** for paid plans (cheaper plans with their start date, or Free, which needs nothing) and shows a pass waiting to start ("Then Plus from …") |
| Settings | General / Account / Usage tabs (above). Language and default model follow a signed-in user to every device; theme stays per device |
| Support | The channels you set on the admin Support page, and a contact form (5 messages per person per day) that lands in the admin Support inbox |
| Feedback and bugs | **Feedback** in the account menu and on the About page (a 1–5 rating, idea / something I like / a problem / something else, a message); **👍 / 👎** under every saved reply (👎 offers a reason); **Report a bug** with the flag under any reply or in a chat's ••• menu (what went wrong, details, and "Include this conversation", ticked by default). Guests too; 10 a day per person, 30 per network. See [Feedback and bug reports](#feedback-and-bug-reports) |

Design: bone paper + charcoal, one signal red, sharp corners, hairlines; Instrument Serif headlines (gray line + italic line),
Pixel Operator HB (CC0, bundled in `apps/web/src/assets/fonts`) for labels at 16px and numbers at 32/48px (its native grid, so it stays crisp), JetBrains Mono for code, Hanken Grotesk body, Hind Siliguri / Tiro Bangla for Bangla, pixel-art icons drawn in code.

## Admin panel

Open http://localhost:5174 and sign in with the default admin (`ADMIN_EMAIL` and the password `pnpm db:seed` printed).
More admins: `pnpm admin:create <email>` (prints a password), or turn on **Admin access** for a user in Users. Lost the
password: `pnpm admin:create <email> --reset-password`.

| Page | What you do there |
|---|---|
| Dashboard | The command centre: system status and alerts, tokens and capacity, providers and models (each connection on its own), users and plans, activity heatmap and peaks, system health, and finance (revenue, provider cost, profit per plan, forecast, expenses). Date ranges, comparison with the previous period, filters and CSV export. See [Dashboard and analytics](#dashboard-and-analytics) |
| Providers & keys | ~70 chat providers from the FreeLLMAPI list, filtered Free / Both / Paid / No key needed. **Add key** (paste many, or import `.env` / JSON / CSV / text), **Connect without a key** for keyless ones, or a custom OpenAI-compatible endpoint. Every key is its own connection ("OpenRouter 1", "OpenRouter 2"…) with its own status, model count, sync, test, weight and daily cap |
| Models | Category board (Fast, Smart, Expert, Coding, Guest, Vision) with order and remove; every discovered model under **Not in use** / **In use** with provider, connections, access, tier, context, speed, reliability, intelligence, guardrails, score and status, and one-click category buttons. Expand a model for per-connection health and a **Test** button |
| Plans | Price, pass length, **weekly allowance** (the 5-hour limit is worked out from it: weekly ÷ 7 ÷ 24 × 5), what users see of their usage (Percent, Tokens, Both or None, with a live preview from the plan's own limits), messages per minute, priority, and **Access**: which efforts (Fast, Smart, Expert, Code effort), Read images, Attach files, web searches and pictures per day. The Visitors card sets the guest allowance |
| Support | Your support channels (email, WhatsApp, Facebook, contact form on/off) and the inbox: open / closed, private notes, close and reopen. The sidebar shows how many are open |
| Feedback | Feedback and Bug reports (new / seen / planned / fixed / won't fix, private notes; a bug report opens to the request behind the reply, each provider attempt, and the conversation when included) and Reply ratings (👍 / 👎 per effort and model, the reasons, the latest 👎). The sidebar shows how many are new |
| Users | Search and filter by status; **Add user** (email + password, made up and shown once if left empty; optional verified phone and plan). The ⋯ menu on each user: give a plan (with the bKash/Nagad/bank payment; it replaces their current plan from now, and Free ends their pass), reset usage, edit details (name, email, phone, verified flags), set a new password (signs them out), sign out everywhere, deactivate / reactivate (can't sign in, nothing deleted), ban for a policy violation (reason, 1/7/30 days or until lifted; a timed ban lifts itself), delete (type the email to confirm; chats, files and sign-ins go, passes/payments/logs stay by id). Admin accounts are protected: turn off admin access first. Every action is in the Audit log |
| Payments | Payment history: approve or reject submitted transaction IDs. Approving starts the pass now for an upgrade or a first pass; a cheaper plan (or the same plan again) bought during a pass starts when that pass ends (`passStartFor`), and the approval says when. Record a refund you sent back, optionally ending the pass |
| Payment setup | Your bKash / Nagad / Rocket numbers (personal or merchant), bank details, Bangla QR image, SSLCommerz store details (saved for later), notice and support contact. Live preview of what users see |
| Request logs / Audit log | Every message sent, and every change an admin made |

Security: the panel only allows sign-in (no sign-up, no password reset), refuses non-admins,
blocks cross-site requests, and uses its own login cookie. In production, also put its domain
behind Cloudflare Access.

Try it (Git Bash):

```bash
curl -c jar -H "Origin: http://localhost:3000" -H "content-type: application/json" \
  -X POST localhost:8787/api/auth/sign-up/email \
  -d '{"email":"me@example.com","password":"a-long-password","name":"Me"}'

curl -N -b jar -H "Origin: http://localhost:3000" -H "content-type: application/json" \
  -X POST localhost:8787/api/chat -d '{"modelId":"fast","content":"Hello"}'
```

Locally, phone verification is off (`REQUIRE_PHONE_VERIFICATION=false`) and OTP codes are
printed in the `pnpm dev` terminal instead of being sent by SMS.

## Dashboard and analytics

The admin panel opens on the dashboard. Every number comes from real records; where something isn't
known (a provider that doesn't publish its limits, a paid model without a price) the dashboard says so
instead of guessing.

**What's recorded for each message** (`request_log`, no message text): the plan the person was on, the
mode they picked and the pool that answered, provider, connection, model, tokens in/out (marked when
estimated), what it cost us at the provider (from the provider's reported charge or its price list; free
models cost nothing; a paid model with no price is "unknown", never counted as free), timing, images and the
error kind. Every call to a provider is in `request_attempt`, including the failed ones before a key
answered, so rate limits, timeouts and refused keys can be counted per connection. Rate-limit headers from
providers' replies are kept per connection (`quota_snapshot`); OpenRouter and DeepSeek balances are
checked hourly. All of this is written after the reply has finished streaming, so chats aren't slowed down.

**History survives deletions.** Logs, passes and payments refer to users, connections and providers by
id only. A deleted account keeps its usage and payments (by id; a database trigger clears the payer's phone
number); deleted connections keep their names in `archived_connection`.

**Summaries.** `usage_hourly`, `attempt_hourly`, `user_day` and `platform_daily` are rebuilt from the
raw logs (`packages/server/src/services/analytics`): every 5 minutes by the API Worker's cron, and by the
dashboard itself when they're more than a minute old. Raw logs are kept 180 days (setting
`analytics.retentionDays`); the summaries keep the totals for good. Tested with 1 million messages:
a 30-day tab loads in 1–3 seconds; the 5-minute refresh takes under a second.

**Definitions.** Days are Dhaka days (midnight UTC+6). *Online now*: sent a message in the last 5 minutes.
*Active*: sent at least one message in the day / 7 days / 30 days (guests counted separately). *Free*:
registered without an active pass. *Session*: messages less than 30 minutes apart. *Success rate*: answered ÷
(answered + failed), cancelled messages left out. *Capacity* adds up only the same unit and window
(requests / tokens / USD credit; day / month / balance), counts connections marked "same account" once and
never adds per-minute limits; enter a connection's quota on its provider page (**Edit** a key).

**Money.** Revenue is taka, provider costs are dollars. The USD→BDT rate is fetched once a day from a free
service (ExchangeRate-API, falling back to the fawazahmed0 currency API) and each day's costs use that
day's rate. *Cash collected* = payments approved in the range minus refunds; *revenue earned* spreads each
pass's price over its days (a pass bought on the 28th mostly counts next month). *Estimated profit* =
earned − provider cost − other expenses (entered on the Finance tab). Estimates, not accounting figures.

**Alerts** (`alert` table) open and resolve themselves: providers failing, keys rejected, all connections
resting, a mode with no working model, quotas or balances running low, success rate dropping, traffic or
cost far above the same hour on the previous 7 days, a person with many failures or very heavy use,
payments waiting over 12 hours, scheduled jobs stopped, a slow database, a stale exchange rate and messages
on unpriced models. Open, unseen warnings show as a badge on **Dashboard** in the menu.

**Locally**, wrangler doesn't run cron triggers; the dashboard refreshes the summaries when it loads. To run
the jobs by hand: `pnpm --filter @repo/api exec wrangler dev --test-scheduled`, then
`curl "localhost:8787/__scheduled?cron=*/5+*+*+*+*"` (or `30+21+*+*+*` for the daily one).

## Providers and models

Nothing is assigned out of the box: you connect providers, and you decide which models answer.

1. **Connect.** Admin → Providers & keys. The catalog (`apps/admin/shared/catalog.ts`) lists the chat
   providers from FreeLLMAPI, each marked **Free** (free models or tier only), **Both**, **Paid**, and
   whether it needs a key. Keyless ones (LLM7, OVH AI Endpoints, Kilo, AI Horde) have **Connect without a
   key**. Add as many keys per provider as you like; each becomes its own connection.
2. **Discover.** Adding a key (or connecting) reads that connection's `/models` list right away, and
   **Sync** does it again. **Every hour** the API Worker's cron syncs every enabled provider on its own
   (`hourlyProviderSync`): new models wait under Not in use, a model no key lists any more is marked
   missing (a dashboard alert fires if it's assigned to a category), and keys marked Invalid are checked
   again with the same no-quota check as the Test button, coming back when the provider accepts them.
   (Locally, `wrangler dev` doesn't run crons by itself; trigger one as described in the dev notes.)
   Only chat models are kept: embeddings, speech, image and video generators and
   Pollinations' community wrappers are left out, using the provider's own labels where it has them. Each
   connection remembers which models it can serve, so a key whose account can't use a model isn't sent there.
3. **Assign.** Admin → Models. New models wait under **Not in use**. Click a category to add a model; the
   same model can sit in several. Order inside a category is the order the router tries them.

| Category | Who it answers |
|---|---|
| Fast, Smart, Expert | What users pick in the app. The router tries the assigned models top to bottom and fails over, also when a model connects but sends back nothing (its thinking isn't shown and its tokens aren't charged; Request logs show it as a failed attempt) |
| Coding | The **Code effort** only (picked in the Code workspace, Max plan by default). Fast, Smart and Expert keep their own pools in the Code workspace; Chat never uses Coding. With images the Coding models can't read, a Vision model reads them into text first (exact text, code and errors) and a Coding model answers; Request logs show it as "Images read by …" |
| Guest | Guests. They see "Fast"; this pool answers them. Turn the Guest model off to let guests use Fast instead |
| Vision | Messages with images, when the chosen category has no model that reads images |

**Bangla and Banglish.** Each category's model list has a **Bangla** switch per model. Messages in Bangla
script, or in Banglish ("ami kal ki korbo"), go only to the models switched on; English uses all of them. A
short follow-up ("ok", "thanks") keeps the conversation's language; "bangla te bolo" / "in English" ask
outright (`detectLanguage` in `packages/core/src/language.ts`). Without a Bangla model that can answer, the
usual models answer.
- **Style rule:** Bangla replies are told to write natural, everyday Bangladeshi Bangla; Banglish is answered in Banglish.
- **Broken-text guard:** a Bangla / Banglish reply is held for its first 160 characters and checked (other
  scripts such as Chinese or Devanagari, accented Latin letters, broken vowel signs, English letters inside a
  Bangla word). If it's broken and another Bangla model is left, that model answers instead; the user never sees
  it. Every Bangla reply is also checked in full (`request_log.banglaBroken`).
- **Two-step** (per category, "How Bangla is answered"): a model *not* marked Bangla works out the answer in
  English (the user sees "Thinking…"), then a Bangla model writes it from that draft, keeping formatting, code,
  numbers, links and [n] sources. Both calls count against the user's allowance and costs; the log row's
  `draftProviderId` / `draftUpstreamModel` / `draftInputTokens` / `draftOutputTokens` say who drafted. Pictures
  and "who are you" questions are always answered directly. If no thinker gives a draft, the Bangla models
  answer directly.
- **Admin:** the category page shows each model's Bangla record (replies, broken, switched away, drafts; last
  30 days) and a **Bangla test** that asks every model the same 3 questions (2 Bangla, 1 Banglish) and flags
  broken answers. Request logs mark Bangla / Banglish messages, two-step drafts and broken replies.

Each fact on the Models page says where it came from: **provider** (its `/models` data), **catalog**
(FreeLLMAPI's mid-2026 list: tier, intelligence and speed ranks), **est.** (worked out from the name) or
**measured** (real chats in the last 24 hours: time to first word, success rate). Nothing is made up; a
value nobody reports shows "—". The score is the average of the parts that exist (at least two).

How failures count: a 401 (or a 403 that says the key is bad) takes the key out of the pool. A 403 for
one model, a 404 or a 410 (retired model) only marks that connection unavailable for that model. On a
keyless connection, "a key is required" also counts against the model, not the connection.

The CLI still works for bulk keys (`pnpm key:add <providerId> <label> <key>` or `--file keys.txt`);
press **Sync** on the provider afterwards so its models are discovered.

Keys are encrypted with `ENCRYPTION_KEY` (AES-256-GCM). **Back that key up.** If you lose
it, every stored key has to be added again.

## Plans and usage

Usage is counted in **weighted tokens**: a message's input + output tokens × its effort's multiplier
(Fast 1×, Smart 2×, Expert 3×, Code 4×; set on each model's page). Every plan has a **weekly allowance**,
and a **5-hour limit** that spreads it evenly over the week: weekly ÷ 7 days ÷ 24 hours × 5 hours = weekly ÷ 33.6
(1,000 a week → 30 per 5 hours). Both windows work like
Claude's: one starts with the first message after the last one ended and resets at a fixed time.

- A message is checked against both windows, then its estimate is **reserved** under a per-user lock (so
  several tabs at once can't go past the limit), and the real amount is **settled** when the reply ends.
  Nothing is charged when no model could answer.
- The `done` event carries the new usage, so the bars move at once. What users see (percent, tokens or
  both) is the plan's **Users see** setting; the API leaves token numbers out when the plan shows percent only.
- Defaults: Visitors 100K, Free 150K, Plus 1.5M, Pro 4M, Max 10M per week; Max ৳1,999. Changes apply to
  the next message. Web searches and pictures stay separate daily counts (Plans → Access, or Chat tools).
- The engine is `packages/core/src/limits.ts` (windows, multipliers, `planLimitsFromWeekly`) and
  `packages/server/src/services/usage.ts` (reserve / settle). Request logs show `effort`, `multiplier`
  and `weightedTokens` per message.

## File attachments

People attach files to a message the way they would in any AI chat app. The backend enforces the
limits; the apps never show them.

| Setting (API Worker vars) | Default | |
|---|---|---|
| `ATTACHMENT_MAX_FILES` | 10 | Files per message, all kinds together |
| `ATTACHMENT_MAX_BYTES` | 5242880 (5 MB) | Per file |
| `ATTACHMENT_RETENTION_DAYS` | 15 | Files are deleted after this |

**Upload.** `POST /api/attachments` checks the size, works out the real type from the file's bytes (a renamed
file is judged by what it is; programs such as `.exe` are refused), and counts the message's files under a
lock so parallel uploads can't go past the limit. The chat request checks the count again.

**What models get** (`packages/server/src/services/attachments.ts`, `apps/api/src/routes/chat.ts`):
- Images (PNG, JPEG, WebP, GIF) go to models that can see them (the category's own, else the Vision pool).
- PDF, Word (`.docx`, old `.doc` approximately), Excel, PowerPoint, OpenDocument, RTF, text and code are read
  as text once, at upload, and included with the message, trimmed to fit the model.
- A zip gives its list of files. Video, audio, other archives and image formats models can't open are
  mentioned by name only.
- Nothing about a file fails a message: when a model can't use something (no image-reading model, a scanned
  PDF with no text, a video), the reply still comes, and a `notice` event tells the app what was skipped.
- Files from the last few messages stay in context, so follow-up questions work.

**Storage.** Cloudflare R2, binding `FILES` in `apps/api/wrangler.jsonc` (`wrangler dev` simulates it locally):
the file at `u/<userId>/<attachmentId>`, its text at the same key + `.txt`. Only the owner can download.
Files go after 15 days: an R2 lifecycle rule in production, plus the API Worker's daily job (which also
deletes the database rows); deleting a conversation deletes its files at once. Before deploying:

```bash
wrangler r2 bucket create aikhane-files
wrangler r2 bucket lifecycle add aikhane-files expire-after-15-days --expire-days 15
```

Reading PDFs needs more CPU time than the Workers Free plan allows; use the Workers Paid plan.

## Chat tools: Create image and Web search

Set up on the admin **Chat tools** page (keys are encrypted with `ENCRYPTION_KEY` and never sent back; each
card has a **Test** button that makes one real call). Signed-in users get a daily allowance per plan (Free 3 pictures
and 10 searches, Plus 10/30, Pro 25/100, Max 50/200 by default; counts restart at midnight in Dhaka; 0 = "Upgrade").
Guests are asked to sign up. While a tool isn't set up it's hidden from users (admins see "Set up in admin").

- **Create image** (`tool: "image"` on `POST /api/chat`, `apps/api/src/routes/image.ts`): Cloudflare Workers AI,
  FLUX.1 schnell by default (~140 pictures a day free); the admin can switch to Cloudflare's other own models: FLUX.2
  klein 4B (~85), FLUX.2 klein 9B, FLUX.2 dev, Leonardo Phoenix and Lucid Origin (better, but only 3–7 free a day). They
  share the account's 10,000 free neurons a day. Needs the account ID and an API token with the Workers AI
  permission (Read and Edit). Bangla descriptions are first put into English by the chosen mode's model. Every request is checked by
  **Llama Guard 3** on the same account; refused ones get a friendly "can't make that picture". The picture is saved
  like an attached file on the reply (R2, deleted after 15 days) and streamed as an `image` event.
- **Web search** (`tool: "search"`): no paid search API. Sources, in order: **your own SearXNG server**
  (VPS), a **Hugging Face backup** (a free Gradio Space running a small ddgs search app that answers like SearXNG),
  then **Wikipedia** (free, no key); Tavily is optional. Each server has its own key in `X-AiKhane-Key` (no key: 404).
  The first that answers wins; a server that just failed rests for 2 minutes; the 5-minute job checks both servers at
  once (and keeps the free Space awake); the dashboard alerts when your server is down 10+ minutes (critical when the
  backup is down too). Setup:
  [infra/search/README.md](infra/search/README.md). The message (plus the previous question for short follow-ups)
  is searched with strict SafeSearch, adult sites are dropped, the pages go into the model's instructions with
  "cite as [1]", and the app shows them under the reply (`sources` event, saved on the message). If no source
  answers, the reply still comes, with a notice saying it didn't search.
- Usage is in Request logs (`tool` and `toolSource` columns: which source answered) and on the dashboard's Activity tab.

### Files from chats

- **When:** `wantsFile` (`packages/core/src/file-output.ts`) spots messages asking for a file (formats by name,
  "file"/"document" with a making verb, Banglish and Bangla). Only those carry the file instructions (they cost tokens).
- **How the model makes one:** it writes the file's full contents between `<aikhane-file name="NAME.EXT">` and
  `</aikhane-file>` (`FILE_OUTPUT_PROMPT`); the extension sets the type. Documents (.pdf, .docx) are written in
  Markdown, spreadsheets (.xlsx) as CSV. The parser (`parseFileBlocks` in `packages/shared/src/files.ts`) is shared
  by the API and the app, so the app shows a card where each block sits while the text streams.
- **Building** (`packages/server/src/services/file-output.ts`, after the reply, up to 5 files):
  - **PDF:** the Markdown becomes a print page (Noto Sans / Noto Sans Bengali, so Bangla is drawn correctly) and
    **Cloudflare Browser Run** prints it (`POST /accounts/{id}/browser-run/pdf`) with the Create image account ID
    and API token. The token needs **Browser Run – Edit** besides Workers AI. Free Cloudflare accounts get 10 browser
    minutes a day. If the PDF can't be made (no permission, limit, outage), a Word file is made instead and the
    card says so (`note: "pdf_fallback"`; the reason is logged as "files: PDF failed").
  - **Word:** `docx` from the Markdown (headings, lists, tables, code, quotes; Bangla in Nirmala UI).
  - **Excel:** `write-excel-file` from the CSV (numbers stay numbers).
  - **CSV** (with a BOM so Excel reads Bangla), **Markdown, text, JSON, HTML, XML, SVG and code** as written.
- **Saved chats:** stored like attachments on the reply (R2 `u/<userId>/<id>`, `expiresAt` from the plan's
  retention, deleted with the chat) and streamed as `file` events (`{ name, attachment, note? }`) before `done`.
  Reopened chats match each block to its stored file by name (a .pdf block with a .docx file is the fallback).
  Earlier replies' files aren't sent to the model again: their contents are already in the reply's text.
- **Incognito:** the file is sent once in the `file` event (`inline`: base64) and never stored; the tab keeps it in
  memory and releases it when incognito closes.
- **Guests:** `FILE_TEXT_PROMPT` (contents as text to copy, no links) and a `files_signup` notice; no files are built.
- **Tokens:** the file's text is part of the reply, so it counts toward the user's limits like any reply.

 when it
looks like math. Prices like "$5 and $10" stay text (`apps/web/src/lib/math.ts`).

## VS Code extension

`apps/vscode` is AiKhane's Code workspace inside VS Code (and Cursor, Windsurf, VSCodium, VS Code Insiders): a
panel in the activity bar, for every account including Free, with a **coding agent** that reads the project, edits
files and runs commands. It can't reach Chat, images, Settings or payments.

**Connecting (like Figma's desktop sign-in).** No password is typed in the editor, and no token is ever in a link.

1. **Sign in** in the panel opens `https://<site>/connect/vscode?state=…&challenge=…&editor=vscode` in the browser.
   The extension keeps `state` and a PKCE `verifier` (48 random bytes); `challenge` is its SHA-256.
2. The page signs the person in if needed (`?next=` brings them back, also through Google and phone checks),
   shows **Connect to VS Code** with the account it's signed in as and, on **Open AiKhane in VS Code**, asks
   `POST /api/connect/start` for a one-time code: 8 characters (`ABCD-1234`), 10 minutes, one use, kept as a hash in
   Better Auth's `verification` table with the challenge.
3. The browser opens `vscode://aikhane.aikhane/auth?code=…&state=…` (or `cursor://`, `windsurf://`…). The extension
   checks `state` and sends `POST /api/connect/exchange` `{ code, verifier }`; the server checks the verifier against the
   challenge and creates a session with `client: "vscode"`. A stolen code is useless without the verifier.
4. If the browser can't open the editor, the page shows the code: **Have a code from the website? Enter it**.

The token lives in VS Code's SecretStorage (the system keychain). The editor counts as one of the account's 3 devices
("VS Code on Windows", from its user agent `AiKhane-VSCode/<version> (<OS>; <editor>)`). When it's signed out (the
device limit, Sign out of all devices, Settings → Devices), the panel says why.

**What an editor sign-in can reach** (`editorMayUse` in `packages/server/src/services/connect.ts`): `GET /api/me`,
`/api/me/usage`, `/api/models` (the Code workspace's efforts only), `POST /api/chat` forced to `mode: "code"` (no
Create image), Code conversations only (list, search, read, rename, delete), attachments, `/api/devices/notice`, and
Better Auth's `get-session` and `sign-out`. Everything else answers `forbidden`: Chat conversations, preferences,
billing, support, the device list, name, password, email, account deletion. The website can't be signed in with an
editor's token, and `/api/connect/start` refuses one.

**The coding agent.** Every message from the panel goes to the agent. A reply can carry actions, which the
extension runs and answers with their results, step after step, until a reply has none (the task is done), the
person rejects something or presses Stop, or 25 steps have passed (**Continue** goes on). Three modes, in the
message box's toolbar:

| Mode | Edits | Commands |
|---|---|---|
| **Ask before edits** (default) | Each edit goes into the editor's copy of the file (not saved) and a diff opens with the file itself on the right: keep it all, revert parts with the diff's arrows, or type changes of your own, then **Accept** (saves what's there) or **Reject** (puts the file back). Accepting a changed version tells the agent so | Wait for **Run** / **Don't run** |
| **Edit automatically** | Saved at once. Each edit has **Review** (the diff) and **Undo** | Routine ones run straight away: tests, builds, lint and type checks, the project's dev server, `git status` / `diff` / `log`, version checks (one plain command, no `&&`, pipes or redirects). Others wait for **Run** / **Don't run** |
| **Plan** | None: only read, list, search and problems. The reply is a numbered plan; **Start** carries it out, asking before edits or editing automatically | None |

After a run, **Changed N files** offers **Review** (each file's diff from before the run) and **Undo all**. Undo,
Undo all and partly kept edits are told to the agent with the next message. A rejected edit or a command not run
stops the run: the agent waits for what the person wants instead.

The actions are text in the reply, so every model behind the router can use them (no provider tool calling):
`<read path="…" lines="401-800"/>`, `<list path="…"/>`, `<search query="…" path="…"/>`, `<problems path="…"/>`,
`<edit path="…">` with `<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE` blocks, `<write path="…">whole file</write>`
and `<run>command</run>` (`<run background="true">` for a dev server or watcher), and `<stop>command</stop>` to stop what it started (`<stop/>`: all of it; the project description lists what's running). Small models that write their own tool-call habit (`<tool_call><function=read_file>…` or
`<tool_call>{"name": …}`) are understood too. The results go back as the next message, `<results>` with a reminder of
the task (early messages can drop out of the model's view) and notes such as "The user undid your change to …". The
parser, edit matching (exact, then ignoring trailing spaces, then ignoring indentation, which it then fixes), results
and the website's display are `packages/shared/src/agent.ts`; the prompt is `AGENT_PROMPT` and `agentInstructions`
in `packages/core/src/coding.ts`; the extension's side is `apps/vscode/src/agent/` (`runner.ts` runs actions,
`changes.ts` edits / diffs / undo, `workspace.ts` paths and reading, `commands.ts` commands).

The API takes `agent: { mode, project }` with `mode: "code"` only: the agent's prompt replaces the Code workspace
prompt, `project` (folder, top-level files, package.json scripts, the open file; 4,000 characters at most) goes into
the instructions, and "Ask for a file" and Bangla two-step answers are off (both would break actions). Identity and
language checks look only at what the person wrote, not at results. On the website, agent chats show each action as
a short line ("› Edit `src/cart.js`") and results-only messages aren't shown.

**What the agent can touch.** Paths resolve inside the open folder only (with several folders open, the first part
of the path names the folder): never outside it, never through a link that leads out of it, never `.git`, never a
secret file (below). Files are read as the editor has them, unsaved changes included; 400 lines a read, files over
1 MB refused. Searches skip `node_modules`, `dist`, `build` and similar. Commands run in the project folder (cmd.exe
on Windows, /bin/sh elsewhere) with no input, `CI=true` (test runners run once instead of watching), up to 2 minutes,
stopped with their child processes on Stop; the full output is in the **AiKhane** output channel and the agent gets
the start and the end of it. A command that doesn't end by itself (a dev server, a preview, a watcher:
`<run background="true">`, or recognised from the command, like `npm run dev`, `next dev`, `vite`, `flask run`) runs
in its own terminal instead (**AiKhane: npm run dev**), where the person sees it and can type to it. The agent waits
until it looks up (a local address, "ready", "listening"; 30 seconds at most) and gets the output so far; it keeps
running after the run. Its card has **Show terminal** and **Stop**; closing the terminal, Ctrl+C in it, or closing
the editor stops it too (`apps/vscode/src/agent/servers.ts`). Commands that can reach beyond the task (stopping
programs by name, recursive deletes, `git push` / `reset --hard` / `clean`, publishing, deploying, `sudo`, piping a
download into a shell, dropping a database) always ask, with a warning, in every mode; the agent is told to stop
things with `<stop>`, never by killing processes (`commandRisk` in `apps/vscode/src/agent/clip.ts`).

**Usage.** Each step is a message with the whole conversation so far, so a task of several steps costs several
messages' tokens (times the effort's multiplier). On Free, an Expert run reaches the 5-hour limit after about two
steps; Fast goes further.

**In the editor**

| | |
|---|---|
| Panel | Code chats (the same list as the website's Code workspace), Markdown replies and the agent's steps as cards (each read, search, edit, command, with its result and buttons). The message box holds the attached code, the message, and a toolbar: **+** (add the selected code, the current file, or a file from the workspace; secret files aren't listed), the mode, the model, and Send (Stop while AiKhane works). No usage meters: when 10% or less of the 5-hour or weekly limit is left, a notice above the message box says how much, with a live countdown to the reset and its time; once used up it says so, and a message that was refused stays in the box |
| Code blocks | **Copy**, **Insert** (at the cursor, replacing the selection), **Apply** (replaces the code the question was about; a diff first, then Apply / Discard) |
| Right-click code | **Ask AiKhane about this** (the selection, with file name and lines) |
| Right-click a file | **Explain this file with AiKhane** |
| Light bulb on an error | **Fix with AiKhane** (the problem and 20 lines around it) |

What the person attaches is capped at 24,000 characters. Secret files are never read, attached or changed: `.env` and
`.env.*` (templates like `.env.example` are fine), `.dev.vars`, keys and certificates (`.pem`, `.key`, `.p12`,
`.pfx`, `id_rsa`…), `credentials` / `secrets` files, `.npmrc`, `.netrc` (`isSecretFile` in `apps/vscode/src/message.ts`).

**Run it locally.** Start the three dev servers, then:

```bash
pnpm dev:vscode      # builds the extension and opens a VS Code window running it
                     # (AIKHANE_EDITOR=cursor pnpm dev:vscode for Cursor)
pnpm --filter ./apps/vscode test   # PKCE, codes, events, secret files, the agent's parser, edits, results and paths
pnpm --filter ./apps/vscode typecheck
```

Run that way, the extension uses `http://localhost:5173`. Installed, it uses `https://aikhane.com`; the setting
`aikhane.serverUrl` points it elsewhere (changing it signs the editor out). The first time the browser opens the
editor, the editor asks whether to let the extension handle the link.

The panel is a webview with a strict content policy (scripts by nonce only, no inline styles); replies go through
`marked` and DOMPurify. The extension is `apps/vscode/src` (Node), the panel `apps/vscode/webview` (browser), both
built by esbuild (`build.mjs`). Publishing to the Marketplace and Open VSX comes later.

## API

| Method | Path | |
|---|---|---|
| `*` | `/api/auth/*` | Better Auth: email/password, Google, phone OTP, sessions, bearer tokens. `POST /api/auth/sign-in/anonymous` starts a **guest** session |
| `GET` | `/api/models` | `{ models, images }`: the menu (hidden pools left out; `?mode=code` adds the Code effort, with `unavailable: true` while no model is assigned), `locked: true` outside the user's plan, `"vision"` in `capabilities` when a model reads images; `images` is `yes` / `signup` / `no` for the Vision pool |
| `GET` | `/api/me` | User, plan, usage per window (`percentUsed` always; `used`/`limit` only when the plan shows tokens), `usageDisplay`, `features` (`code`, `attachments`, `codePlan`), `preferences`, today's tools |
| `PATCH` | `/api/me/preferences` | `{ language?, defaultEffort? }` (signed-in users; guests get `forbidden`) |
| `GET` | `/api/me/usage` | The Usage tab: windows, this week by effort, pace forecast, efforts with multipliers, features, tools |
| `GET` | `/api/support` | The support channels you filled in (no login needed) |
| `POST` | `/api/support/messages` | `{ name, email, subject, body }` → the admin Support inbox (any session, guests too; 5 a day) |
| `POST` | `/api/feedback` | `{ category: idea \| like \| problem \| other, rating?: 1–5, message, page?, language? }` → Admin → Feedback (any session, guests too; 10 a day per person and 30 per network, with bug reports) |
| `POST` | `/api/feedback/bugs` | `{ reason: wrong \| format \| stopped \| error \| slow \| other, details, conversationId?, messageId?, includeChat, transcript?, errorText?, page? }`: finds the request behind the reply by its message id and, with `includeChat`, keeps the last 30 messages up to it (`transcript` for chats that aren't saved). Only the person's own chat and reply are linked |
| `PUT` | `/api/messages/:id/rating` | `{ thumb: "up" \| "down" \| null, reason? }` on the person's own saved reply; `GET /api/conversations/:id` returns each reply's `rating` |
| `POST` | `/api/chat` | `{ mode?, modelId, content, tool?, incognito?, attachmentIds?, images?, conversationId?, history?, agent? }` (`agent: { mode: "ask" \| "auto" \| "plan", project? }`: the coding agent, Code workspace only; see [VS Code extension](#vs-code-extension)) (`mode`: `chat` (default) or `code`; `modelId: "code"`, the Code effort, only with `mode: "code"` and only on plans that include it: `model_locked` with `upgradeTo` otherwise) → server-sent events (`meta`, `notice`, `sources`, `thinking` (once: the model is thinking; its text is never sent), `delta`, `image`, `file` (a file the model made: stored, or inline in incognito; see [Files from chats](#files-from-chats)), `done`, `error`). `attachmentIds`: files uploaded for this message; `images`: inline PNG/JPEG/WebP/GIF data URLs (signed-in API clients; guests can't attach). `notice` lists files the model couldn't use as they were |
| `POST` | `/api/attachments` | Multipart `file` + `draftId` (one id per message being written): checks size, real type and the per-message count, stores the file in R2 and returns `{ id, name, kind, readable, … }`. Errors: `file_too_large`, `too_many_files`, `file_type_not_allowed`, `file_unreadable`; guests get `forbidden` + `signupRequired` |
| `DELETE` | `/api/attachments/:id` | Removes a file that wasn't sent |
| `GET` | `/api/attachments/:id` | A file the user sent (owner only). Images inline; everything else downloads (`?download=1` forces it) |
| `GET` | `/api/conversations` | List (`?mode=chat\|code`, `?cursor=` for more) |
| `DELETE` | `/api/conversations` | Deletes all the user's chats (`?mode=` for one workspace) with their files |
| `GET/PATCH/DELETE` | `/api/conversations/:id` | Read, rename, delete |
| `GET` | `/api/billing/options` | Plans for sale and the payment methods you turned on (no login needed) |
| `GET` | `/api/sign-in-options` | `{ google }`: whether "Continue with Google" is set up (no login needed; cached 5 minutes) |
| `POST` | `/api/connect/start` | `{ state, challenge, editor }` from the website's `/connect/vscode` page (signed-in account; a verified phone when sign-up asks for one) → `{ code, url, expiresAt }`: a one-time code and the link that opens the editor. See [VS Code extension](#vs-code-extension) |
| `POST` | `/api/connect/exchange` | `{ code, verifier }` from the extension (no login) → `{ token, user }`: an editor sign-in that only reaches the Code workspace |
| `GET` | `/api/devices`, `/api/devices/notice` | The account's devices; why this device was signed out (once). `DELETE /api/devices/:id` signs one out |
| `POST` | `/api/billing/payments` | `{ planId, method, transactionId, senderNumber? }` → waits in Payments for review |
| `GET` | `/api/billing/payments` | The user's own payments and their status |

Errors are always `{ "error": { "code", "message" } }`. The codes are listed in `packages/shared`.

### Feedback and bug reports

People tell you what they think in three ways, all in Admin → **Feedback** (`apps/admin/src/pages/Feedback.tsx`):

- **Feedback** (account menu, About page): a rating, a kind and a message, with the page, device and language.
- **Bug reports** (the flag under a reply, a chat's ••• menu): what went wrong and details. A report about a reply
  links the request behind it: the request log keeps each reply's message id (`request_log.messageId`), so the admin
  sees the effort, provider, model, timing and every provider attempt with its error. "Include this conversation"
  (ticked by default) keeps the messages up to that reply: from the database for saved chats, from the screen for
  guest and incognito chats. The error the person saw is kept too.
- **Reply ratings** (👍 / 👎 under saved replies): one per person and reply, with the effort, model and provider that
  answered (no message text), counted per model in Reply ratings.

Everyone can send them, guests included (10 a day per person, 30 per network). Deleting an account deletes its
feedback and bug reports and unlinks its ratings (`forgetFeedback` in `packages/server/src/services/accounts.ts`);
guests' feedback isn't tied to their temporary account and stays. The Privacy Policy says all of this.

### Continue with Google

The sign-in and sign-up pages show **Continue with Google** when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are
set (otherwise the button is hidden). Google has already verified the email, so these accounts start with a
verified email. Google always shows its account chooser. A new Google account then verifies its phone, like an
email sign-up (the phone is still what limits free accounts to one per person); a returning one goes straight to
the chat. A guest who continues with Google keeps their usage, as with any sign-in.

If the Gmail address already has a password account, Google doesn't join it (that account's email was never
verified, so joining would let whoever registered it keep access). The page says: "This email already has an
AiKhane account. Sign in with your email and password." Cancelling on Google's screen, a deactivated account and a
suspended one each get their own message (English and Bangla).

**Setting it up** (Google Cloud Console, free):

1. Create a project, then **APIs & Services → OAuth consent screen**: External, app name AiKhane, your support
   email; the scopes are the basic ones (`openid`, `email`, `profile`). Publish the app when you go live (while
   it's in Testing, only the test users you add can sign in).
2. **Credentials → Create credentials → OAuth client ID → Web application.**
   - Authorized JavaScript origins: `http://localhost:5173` and your live address, e.g. `https://aikhane.com`.
   - Authorized redirect URIs: `<BETTER_AUTH_URL>/api/auth/callback/google`, i.e.
     `http://localhost:8787/api/auth/callback/google` locally and `https://aikhane.com/api/auth/callback/google` live.
3. Put the client ID and secret in `apps/api/.dev.vars` (`GOOGLE_CLIENT_ID=…`, `GOOGLE_CLIENT_SECRET=…`) and
   restart `pnpm dev`; live, set them with `wrangler secret put`.

### Guests (chat without an account)
Visitors can chat before signing up, like ChatGPT's logged-out mode. A guest gets the **Guest** plan
(edit it on the admin Plans page, Visitors card): they pick Fast and the **Guest** pool answers, within the
visitors' weekly allowance (100K tokens by default, 2,976 per 5 hours), 3 messages per minute, no phone verification. Abuse limits: at most 20 new guest sessions per IP per hour, and
40 guest messages per network per day (`GUEST_IP_DAILY_LIMIT`). When a guest hits a limit or picks a
locked model, the error includes `signupRequired: true` so the app can show "Sign up free".
**Guest chats are never stored.** The API saves no conversation or message for a guest; the open tab keeps
the chat and sends it along (`history` in `POST /api/chat`) so replies keep their context, and a reload
starts fresh. Only usage records (no message text) are kept, so guest limits still work. Guest accounts
idle for 30 days are deleted by a daily cron (`triggers` in `apps/api/wrangler.jsonc`); their usage records
stay, by id only, so reports don't change. Guests can't buy a plan (`forbidden` + `signupRequired`): it
would vanish with the guest account.

### Security notes
- **Cross-site requests (CSRF).** Cookies are `SameSite=Lax`. On top of that, the API refuses any
  request that changes something and carries a cookie unless its `Origin` is in `TRUSTED_ORIGINS`
  (bearer-token apps send no cookie). The admin Worker only accepts its own origin.
- **Deleting an account** is self-serve: Settings → Account → **Delete account** (`POST /api/auth/delete-user`,
  Better Auth's `user.deleteUser`). A password account confirms with its password; a Google-only account needs a
  sign-in from the last day (otherwise "Sign in with Google again" brings it back to finish). It's permanent: the
  account, sign-ins, sessions, chats and messages go, and so do unsent files and the stored files. Request logs,
  passes and payments keep only the user id, so reports and refunds still work, unlinked from the person. Admin
  accounts can't delete themselves this way. An active plan ends without a refund (the Refund Policy says so).
  Google-only accounts see no Change password form.
- **Devices: 3 per account.** Each sign-in (a Better Auth session) records its approximate city and country
  (Cloudflare's `request.cf`, in `session.create.before`) and, from the device's API requests, `lastActiveAt` (written
  at most every 10 minutes). When a 4th device signs in (`session.create.after`), the device used least recently is
  signed out. The new device is told which one (`signedOutDevices` in `GET /api/me`, once), and the signed-out device
  is told why the next time it opens AiKhane. It finds out through its own random id: localStorage `ak-device`, sent as
  `X-AK-Device` and kept only as a keyed hash; `GET /api/devices/notice`, once. Guests, admins and "sign in as"
  sessions don't count. Settings → Account → **Devices** lists them (device, place, signed in, last active) and signs
  any other one out (`GET /api/devices`, `DELETE /api/devices/:id`); Admin → Users → a user → **Devices** shows the
  same plus IP addresses and signs one out (`POST /api/admin/users/:id/devices/:sessionId/sign-out`, audited).
  Code: `packages/server/src/services/devices.ts`, `packages/core/src/devices.ts` (browser and system from the user
  agent). The limit is `DEVICE_LIMIT` in `@repo/shared`.
- **Deleting doesn't reset the limits.** The person can sign up again straight away (same email, Google or phone)
  and starts with an empty account, but the usage windows carry on: just before an account with a verified phone is
  deleted, its 5-hour and weekly usage is saved in `deleted_usage` under a keyed hash of the number
  (`BETTER_AUTH_SECRET`, never the number itself) for up to 7 days. When a new account verifies that number
  (`callbackOnVerification`), it continues from that usage and the row is removed; the daily job removes expired
  ones (`packages/server/src/services/deleted-usage.ts`). The Privacy Policy describes this.
- **Google never takes over a password account.** A Google sign-in joins an existing account with the same email
  only if that account's email was verified (`accountLinking.requireLocalEmailVerified`); typed emails aren't.
- **Phone numbers** change only by verifying a new one. "Update profile" can't set or clear a number, so one
  phone can't be moved between free accounts without a code.
- **Hidden models stay hidden in errors.** A provider's error text (which often names the real model) goes
  to the admin's Request logs only; users get AiKhane's wording.
- **Replies can't load things by themselves.** Images in a reply show as links, so a reply steered by a
  pasted or attached document can't send chat text to another server through an image address.
- **Security headers** for the static apps are in `apps/web/public/_headers` and `apps/admin/public/_headers`
  (no framing, no MIME sniffing; the admin also asks search engines not to index it).
- **Housekeeping.** The daily job also deletes expired sessions, used phone codes and idle rate-limit records.

### Identity filter (AiKhane persona)
Every model in **Fast, Smart, Expert** and the hidden **Guest** and **Vision** pools answers "who are you / which model is this / who
made you" as **AiKhane, built by The Code Work Studio (TCWS), powered by TCWS-V1.0**, whatever model runs
underneath. The selected model writes the answer itself, so the facts are the same on every model while
the wording and tone are that model's own. It runs in the API (`packages/core/src/identity.ts`, wired in
`apps/api/src/routes/chat.ts`), in three layers:

1. **Question detection.** Intent patterns over normalised words: typos and chat-speak ("who you?", "r u",
   "you'er lying"), English, Bangla and Banglish, doubts ("are you really AiKhane?", "i dont trust you") and
   follow-ups like "are you sure?" or "what's the real model?". A hit adds the **About brief**
   (`identityBrief`) to the model's instructions: the facts, what this kind of question wants, and how to
   sound: natural and short, never the same answer twice, matching the user's mood (a joke if they tease,
   calm if they doubt), a light question back is fine, no other AI named, never mention the notes. The message is then answered and charged like any other; Request logs mark it
   `"Who are you?" (About brief)`. A message that mixes identity with a real task ("who are you, and write
   a poem") or has files gets no brief.
2. **Reply guard.** The first 280 characters of each reply are checked before they're shown. If the model
   introduces itself anyway ("I'm Gemma…", "trained by NVIDIA…", including in Bangla), the whole reply
   becomes the AiKhane line. The guard also knows the names of the models serving the mode, taken from
   their ids (`recursive/flint` → "Recursive", "Flint"), so new models are covered without a list.
   "Thinking" that talks about the setup (the system prompt, AiKhane, the model's own name) is hidden. An answer to an
   identity question is held for 600 characters and must follow the brief (name AiKhane, no other AI or
   company, not even to deny it); if it doesn't, the fixed reply for that question (`IDENTITY_REPLIES`, English
   or Bangla) is shown instead. Its "thinking" is never shown, since it would talk about the brief.
3. **System prompt.** Every message on these modes says who the assistant is (`IDENTITY_SYSTEM_PROMPT`). It
   describes the persona instead of scripting a line: "say exactly this" made models recite it.

Some free models come with their own built-in persona from their provider (Flint says it's "Flint, made by
Recursive"). The guard catches it if it slips out, but such models argue with themselves when asked who they
are, so keep them out of the automatic modes where possible.

Edit the facts in `identityBrief` (and the fallback wording in `IDENTITY_REPLIES` to match); the cases are
covered by `packages/core/test/identity.test.ts`.

## Deploying (later)

1. Create a Neon Postgres database and run `pnpm --filter @repo/db migrate:deploy` against it.
2. Create a Hyperdrive config for it and uncomment the `hyperdrive` block in `apps/api/wrangler.jsonc`.
3. Set secrets with `wrangler secret put`: `ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`,
   `BETTER_AUTH_URL`, `TRUSTED_ORIGINS`, `SMS_HTTP_URL`, `TURNSTILE_SECRET_KEY`, and for
   [Continue with Google](#continue-with-google) `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. `pnpm --filter @repo/api deploy`
5. The default admin: from your own computer (not CI, because it prints the password), run `pnpm db:seed` with
   `DATABASE_URL` pointing at the live database and `ADMIN_EMAIL` set. It creates that admin only while the database
   has none.

## Roadmap

1. ~~Core API: auth, router, key pools, failover, streaming, history, limits~~ ✅
2. ~~Hidden admin panel: keys, models, plans, users, payment approvals, logs~~ ✅ · ~~analytics dashboard (usage, capacity, health, finance, alerts)~~ ✅
3. ~~Web chat app (Vite + React): guest mode, history, model picker, upgrade page, en/bn, light/dark~~ ✅
4. Payments from the user side: ~~submit a TrxID for manual approval~~ ✅ · SSLCommerz (needs a trade license) · top-ups
5. Before launch: real provider keys, SMS gateway for phone OTP, email sending (verification + password reset),
   Turnstile widget in the web app, ~~home page and legal pages~~ ✅ (have a lawyer review them), deploy, git history
6. Telegram bot → Messenger (needs a trade license)
7. Android → iOS → desktop/Mac → VS Code/Antigravity extension
