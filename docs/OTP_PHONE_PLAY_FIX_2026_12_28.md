# OTP input and phone verification before new play

Scope: additive DTO digit normalization and the previously local phone-before-play guard, isolated directly from live main 9a48b3a1. No support assistant, reminder worker, data migrations, secret rotation, account deletion or dependency updates are included.

Read-only production findings on 28 December 2026:
- Last seven days: 19 saved account-phone challenges completed; 8 registration challenges completed (one had an invalid attempt).
- 27 saved SMS delivery records report `pending` with no recorded provider error. This is provider acceptance, not handset delivery confirmation.
- 23 social accounts are verified. Twelve social accounts are unverified (nine within deadline, three expired); none currently has a saved account-phone challenge. This does not establish that every past attempt succeeded: failed send challenges may be deleted by existing code.
- Queried OTP error logs returned no matches; absence is not proof of provider delivery.
- Live Render commit was still 9a48b3a1, without the phone-before-play restriction.

Changes:
- Normalize Arabic and Persian digits before phone/OTP DTO validation; preserve leading zeroes, do not normalize passwords or discard arbitrary invalid characters.
- Block new social accounts with a verification deadline and no verified phone from creating/joining/starting rooms and direct match creation.
- Check all participants before a waiting room starts. Legacy accounts with null deadlines and verified accounts remain allowed.
- Finishing/voting/scoring an existing game is unchanged. Expired-account/deletion policy is unchanged.
- Prefer the matched Express route (case insensitive) for the restriction, so URL casing does not bypass it.

Validation: backend build and all 79 isolated candidate tests passed, including real Nest validation pipe digit cases, guard cases, legacy/verified access and current-game preservation. HTTP tests required local loopback permission. No real OTP was sent and no customer account was edited in these tests.

Deployment: push this exact candidate only; Render main auto-deploys. Verify the resulting commit is live and perform nonmutating endpoint checks. This fix does not guarantee SMS delivery on every carrier; investigate an affected user's actual request before changing provider configuration.
