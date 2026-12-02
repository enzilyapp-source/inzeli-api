<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Phone OTP Setup (Inzeli)

The auth flow now supports phone verification via OTP for registration:

- `POST /api/auth/register/request-otp`
- `POST /api/auth/register/verify-otp`

### Required Environment Variables (OTP Provider)

Choose the SMS provider with:

```bash
# Supported values: twilio | infobip
# Default: twilio
OTP_PROVIDER=twilio
```

#### Twilio SMS

Use Twilio SMS for real OTP delivery:

```bash
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=+1XXXXXXXXXX
```

Optional WhatsApp OTP fallback:

```bash
# Approved Twilio WhatsApp sender, e.g. whatsapp:+14155238886 or +14155238886
TWILIO_WHATSAPP_FROM=whatsapp:+1XXXXXXXXXX

# Recommended for production: approved WhatsApp authentication Content Template SID
TWILIO_WHATSAPP_CONTENT_SID=HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Optional template variables JSON. {{CODE}} is replaced at send time.
# Default is {"1":"<otp>"} for one-variable authentication templates.
TWILIO_WHATSAPP_CONTENT_VARIABLES={"1":"{{CODE}}"}

# For sandbox/testing only. Production business-initiated WhatsApp OTP should use a template.
TWILIO_WHATSAPP_ALLOW_FREEFORM=false

# Enables delayed fallback when Twilio later marks SMS failed/undelivered.
# Use your public API domain; route is POST /api/auth/otp/status.
PUBLIC_API_BASE_URL=https://api.enzily.app
TWILIO_STATUS_CALLBACK_SECRET=change-me

# Optional: prefer WhatsApp first, then fall back to SMS if WhatsApp fails.
# Useful when SMS delivery is unreliable for your target carrier/region.
OTP_PREFER_WHATSAPP=false
```

#### Infobip SMS

Use Infobip SMS for OTP delivery:

```bash
OTP_PROVIDER=infobip
INFOBIP_BASE_URL=https://your-base-url.api.infobip.com
INFOBIP_API_KEY=...

# Shared or owned Infobip sender number, e.g. +447491163443
INFOBIP_SMS_SENDER=+44XXXXXXXXXXX
```

Notes:

- If `OTP_PROVIDER=infobip`, the backend tries Infobip first.
- If Infobip fails and `TWILIO_FROM_NUMBER` is still configured, the backend falls back to Twilio SMS.
- Keep Twilio credentials in Render if you want that fallback path available.

Optional controls:

```bash
# OTP TTL in seconds (default: 300)
AUTH_OTP_TTL_SEC=300

# Max OTP attempts per challenge (default: 5)
AUTH_OTP_MAX_ATTEMPTS=5

# Min seconds between OTP sends per phone (default: 45)
AUTH_OTP_RATE_WINDOW_SEC=45

# JWT lifetime for mobile sessions (default: 365d)
JWT_EXPIRES_IN=365d

# Optional hardening for old users:
# if true, login rejects non-test users without verified phone
AUTH_REQUIRE_VERIFIED_PHONE_ON_LOGIN=false

# Optional debug (never enable in production)
AUTH_DEBUG_OTP=false

# Optional explicit test account bypass list
AUTH_TEST_ACCOUNT_EMAILS=review@enzily.app,review@inzeli.app,test1@test.com,test2@test.com,test3@test.com,test4@test.com
AUTH_TEST_ACCOUNT_PHONES=
```

### Test Accounts (5 accounts including Review)

Seed test accounts with:

```bash
npm run seed:test-users
```

Default password:

- `Test@123456`

You can override it:

```bash
TEST_ACCOUNT_PASSWORD=YourStrongPass npm run seed:test-users
```

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).

## Monthly champions and retained ranks — 1 December 2026

`LeaderboardService.monthlyChampions` provides the public, read-only `/api/leaderboard/monthly` route. It accepts completed `YYYYMM` months and a visible general game, reads finalized snapshots, and joins the current public appearance for visible, non-test accounts. No email, phone or notification data is exposed. Empty history is not reconstructed from current wallets. `seasonYm`/`seasonRange` use Kuwait's UTC+3 month boundaries; existing finalized snapshots are not rewritten.

Migration `20261201000000_preserve_rank_high_water` adds `rankHighWater` to all three game-wallet models. It restores the maximum **recorded** value from wallets, archived season balances, saved leaderboard rows and earned badge thresholds, scoped to the correct user/game/sponsor/dewanyah. Beginner progress below 10 becomes 5. An exact old value that was never archived cannot be recreated; only the recorded milestone/balance can be recovered. No inferred wins or fabricated balances are written. Recovery changes only the new rank-history field, never monthly pearls, credits, purchases, match outcomes or award history.

`common/pearls.ts` retains the high water before lazy resets and after earned progress; scheduled reset does the same before clearing seasonal balances. Conditional updates only raise the stored value. The API display snapshot uses retained progress; raw seasonal badge scores continue driving new awards so a saved rank cannot create duplicate catch-up awards. Monthly pearls remain authoritative for stakes, payouts and leaderboards. Rank snapshots reuse the already-loaded wallet map and one batched rank read to avoid per-game extra reads on authentication/profile requests.

Deployment order: back up production, review/test the migration on a staging copy, apply `npx prisma migrate deploy`, then deploy the matching API and ship the new mobile version. The Render Docker command starts the API and **does not run migrations automatically**. Do not deploy this API against the old schema. Old API binaries remain compatible with the additive columns for rollback; do not drop the columns or reset wallets as a rollback method. No production migration/deployment was executed during implementation.

Validation: API build and Jest regression suite; isolated PostgreSQL 17 migration with synthetic already-reset/old-season wallets; all three scope rollover/catch-up paths, concurrent first-read rollover, transaction rollback, scheduled reset and repeat-reset idempotence in `test/rank-retention.local.cjs`. This script refuses any URL other than `enzily_test@127.0.0.1:55941`. Its destructive fixture `test/fixtures/rank-retention.sql` is only for a disposable local schema: create the current schema there, replay the fixture, apply the retention migration, build, then run the script with that explicit local URL. The repository's oldest SQLite-era migrations cannot bootstrap a fresh PostgreSQL schema; the migration was verified against the current PostgreSQL schema instead. Never execute the fixture against a deployed database.

## Social sign-in / phone deadline — 1 December 2026 (not activated)

Prepared Google/Apple ID-token verification, explicit authenticated linking and a mandatory **7-day phone OTP deadline only for newly created social accounts**. Existing user IDs, passwords and verified-phone registration flows remain; linking does not assign a legacy account a deadline. Never auto-link by email. One-use challenges, provider signature/issuer/audience/expiry validation and Apple's server nonce protect login. Apple codes are exchanged server-side; refresh tokens are encrypted for revocation at deletion. The new nullable deadline and SocialIdentity table are in `20261201010000_social_login_phone_deadline`; legacy rows have no deadline.

`SocialExpiryService` is opt-in via `SOCIAL_PHONE_CLEANUP_ENABLED=true`. It reads only explicit, unverified deadlines, paginates, warns in-app during the last day, row-locks/rechecks before deletion and revocation, retries failures and defers unsettled games. Expired accounts may only read their status, delete themselves or settle their own current room/result/scorekeeping; no new matches. JWT validation now checks user existence so a deleted user's old JWT cannot revive the account. Cleanup never runs during normal tests or by default, and no production deletion/migration was executed. Manual account deletion also revokes linked Apple credentials before deleting the account.

Activation instructions (Arabic): `../inzeli_mvp/docs/SOCIAL_SIGN_IN_SETUP.md`. Server-only variable template: `docs/social-auth.env.example`. Client IDs and provider credentials have not been created/provided; native Google/Apple authentication remains untested against real providers until the owner completes setup. UI flags default off and missing backend configuration fails closed. Do not enable registration until the worker and phone delivery are verified on staging. Both December migrations must precede API deployment; ship another mobile release afterward. Existing build 44 artifacts are unchanged.

Tests: `social-provider.spec.ts`, `social-auth.spec.ts`, `social-jwt.spec.ts`; isolated PostgreSQL checks in `test/social-auth.local.cjs` refuse non-local URLs and explicitly block all external/SMS requests. The script is for a fresh isolated test database after both migrations; it creates only synthetic users, tests phone ownership/replay/clearing deadlines and expiry deletion/cascades, keeps old/verified accounts and their balances, and verifies open-game deferral. Never run it against production.

Deployment preflight — 2 December 2026: a full Neon custom-format backup was restored into an isolated local PostgreSQL database. Both December migrations applied successfully there and then in production, before publishing this API. All 31 pre-existing tables retained identical row counts and data fingerprints (new additive columns excluded), including 167 users. Production schema diff reported no differences. Migrations are transactional; no reset, seed or deletion was run. API build and 55 tests passed; the restored-copy API served app settings, public profiles, historical rankings and a Google challenge successfully. Owner-provided Web/iOS Google client IDs are configured locally for mobile preparation; actual Google authentication still requires end-to-end acceptance testing. Keep `SOCIAL_PHONE_CLEANUP_ENABLED=false` for this rollout. Existing prepared mobile build 44 is unchanged and still needs a new release for the iOS scene fix and new client UI.
