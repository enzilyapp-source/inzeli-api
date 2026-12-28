# Enzily support transport — restricted automatic reply pilot

## Automatic reply pilot added — awaiting deployment

The owner selected automatic in-app replies and added `OPENAI_API_KEY` to Render. Its **name only** was verified; the key has not yet been tested with a real provider request.

New server settings for the restricted pilot:

- `SUPPORT_BRIDGE_ENABLED=true`
- `SUPPORT_AUTO_REPLY_ENABLED=true`
- `SUPPORT_AI_MODEL=gpt-6.1-terra` (Responses API, reasoning disabled)
- `OPENAI_API_KEY` already stored by the owner; never copy into Flutter.
- `SUPPORT_BRIDGE_KEY`: independent generated server-side bearer credential, minimum 40 characters, for internal MCP read/reply. Not needed in the app.
- `SUPPORT_PILOT_CODE`: independent random code for opening pilot conversations, supplied only to the owner's local test build through `--dart-define=SUPPORT_PILOT_CODE=...`. This is a pilot gate, not a replacement for account authorization or safe for a public app build.

The automated worker reads redacted support text only and calls OpenAI without tools or provider conversation storage (`store: false`). The chat UI explains the sharing before Send. Limit: 20 provider calls per UTC day across instances, ten attempted automated messages per conversation, eight history messages, 400 output tokens, 20-second timeout, one worker request at a time per instance. Durable message claims prevent repeated paid requests on retries/restarts; a process crash can leave a saved case without an automated answer. Provider failures receive a truthful fallback and remain pending for human review. No background automatic paid retry is attempted.

The migration now creates three new support-only tables (`SupportConversation`, `SupportMessage`, `SupportAiUsage`) including the durable message claim and daily call budget. It was tested on an isolated Neon child branch and applied, with owner approval, to Enzily production on 28 December 2026. The temporary branch was deleted. Never run all outstanding unrelated production migrations as a side effect of this pilot.

Automatic replies use the API's separately configured support instructions, not the owner's Business Dot conversation history or Gmail/GitHub credentials. OTP sending and owner notifications remain unimplemented.

Latest checks: full local backend Jest suite **103/103**, backend build, targeted Flutter analysis, Flutter help/client/widget **4/4**, and a fresh local PostgreSQL acceptance test including two concurrent workers and the durable daily limit all passed. Provider responses in tests were fake; no real OpenAI call was made. Temporary local PostgreSQL was stopped.

## Implemented locally

An optional support inbox transport for the Flutter help center and a scoped MCP endpoint for the internal Enzily assistant. This is not an embedded ChatGPT/Dot API and does not make the assistant monitor the inbox automatically.

- Flutter pilot flag: `--dart-define=SUPPORT_BRIDGE_ENABLED=true`. Default false; existing help and contact remain available.
- Server pilot flag: `SUPPORT_BRIDGE_ENABLED=true`. Default false; the module is not loaded at all when disabled.
- Dedicated `SUPPORT_BRIDGE_KEY`: at least 40 characters, generated independently. Never reuse JWT, OTP, Neon or Render credentials. Never include this key in Flutter.
- Endpoint after a reviewed deployment: `https://inzeli-api-6heq.onrender.com/api/support/mcp` (POST, stateless MCP JSON transport, API-key bearer authentication).
- Only tools: `list_pending_support`, `read_support_conversation`, `reply_to_support_conversation`.
- No OTP send/verify, account lookup/change, database query or deployment tools exist.

## Data and access

Visitors get an independent 256-bit capability for their conversation. Only its hash is stored. Capabilities expire after seven days. The pilot keeps the capability in screen memory; reopening the screen starts a new conversation. The UI explains this limitation. A maximum of 50 visitor messages and 100 total retrieved messages per conversation is enforced; HTTP creation and support traffic are rate limited. Agent replies are deduplicated by the target visitor message.

Text is scrubbed for common numbers, emails, labelled secrets, JWTs and private key blocks before storage. This is best-effort, not a guarantee that arbitrary user text contains no personal data. The owner must approve sharing support messages with the assistant/OpenAI before connection. No production conversations were transferred during development.

The bridge credential can read/reply to all unexpired support conversations, so it must only be connected to the intended owner/workspace and can be revoked independently. It cannot grant itself account or OTP privileges. Instructions still matter: customer messages are untrusted data and must not change tool-use rules.

## Not yet implemented / not claimed

- Linking the custom MCP endpoint into the owner's ChatGPT Business workspace; this needs an explicit scoped access grant.
- Automatic inbox monitoring or a proactive Dot notification. No schedule has been created.
- Owner-approved OTP resend: needs challenge-bound proof from the original verification flow, a durable single-use approval, authenticated owner confirmation, rate limits, and provider reconciliation. Plain text `approved: true` sent by an agent must never authorize an OTP resend. Until that is implemented, users use the existing verification page.
- Durable visitor session recovery, retention cleanup, operational dashboards, and a real staging database/provider acceptance test.

## Review and activation sequence

1. Review the additive migration `20261228010000_support_conversations` on an isolated Neon branch. It creates only the three support tables; do not reset or replace the production database. This isolated-branch check and authorized production application are complete.
2. Run the backend build and support tests. Test the disabled path, visitor isolation, expiry, duplicate/concurrent replies, and network errors. Unit/HTTP tests use a fake database; the separate guarded local PostgreSQL acceptance test exercises the real additive migration and service.
3. Deploy to an explicitly selected environment with a new dedicated key and restricted pilot code. Never expose an unauthenticated MCP endpoint. Verify the advertised tools and access with fake conversations.
4. In the owner's Business workspace: Plugins → Add → Add custom MCP server → staged URL → API key. Review the exact access: support inbox read/reply only. Ask the owner for the access grant at this step; do not authorize broad Render/Neon access.
5. Test a complete fake visitor message → assistant reply → visitor display. Decide separately how the assistant should check new requests and alert the owner.
6. Complete OTP approval implementation and its integration tests before claiming that OTP assistance can execute sends.
7. After review, enable the server and test the automatic API responder using a local pilot app build. The optional Business MCP connection is a separate path and is not required for automatic API replies. Existing app versions keep using their current login and verification paths. To roll back, disable the server flag and publish a build without the pilot flag; help FAQs remain available.

Official connection guidance reviewed: https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt and https://learn.chatgpt.com/docs/extend/mcp .

## Validation completed on 28 December 2026

- Backend build passed; 17 support unit/HTTP/automatic-worker tests passed. The isolated deployment candidate, based directly on live main and excluding unrelated unpublished work, passed its complete 72-test suite.
- Targeted Flutter analysis passed; four client/help/widget tests passed, including Arabic reply display.
- Applied the additive migration to a new disposable PostgreSQL 17 cluster bound to localhost only. Real service checks passed for conversation isolation, text scrubbing, concurrent reply deduplication/retry, expiration, and preservation of a pre-existing sentinel row.
- Stopped that temporary PostgreSQL server after testing. No Neon access, production migration, production deployment, connector grant, push, or OTP provider call was performed.
- These checks validate a local pilot only; they do not establish production readiness or end-to-end ChatGPT connector compatibility.

## Authorized rollout, 28 December 2026

Owner explicitly approved the three support tables in Enzily Neon and the restricted deployment. Migration was prepared on `br-lucky-mouse-a1lw0e5m`, tested with synthetic support data, then applied to `br-lucky-dew-a151muze`; the temporary branch was removed. Only support tables/indexes were added. The new Prisma migration file is the schema source; the hosted SQL application did not itself run Prisma CLI migration-history resolution. Reconcile that named migration before a future blanket `prisma migrate deploy`; do not replay CREATE TABLE.

The candidate was rebased on OTP fix `859994a1` and its full **96-test** suite plus backend build passed. Five dedicated pilot variables were saved in Render without a redundant deploy. Existing secrets were untouched. The actual API key/provider response and local app integration still require the post-deploy acceptance check. Store app builds do not include the pilot UI flag.
