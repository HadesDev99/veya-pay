# VeyaPay mobile Figma → app matrix

Source: `AJfFgwcorNA7RY8VOMQ3Ml`, page `10 — Product Screens · All Flows`.

The Figma file contains 40 numbered product frames (`Spec / 01` through
`Spec / 40`) plus six explicitly named variants. Android keyboard/large-text
frames and handoff frames are evidence, not additional product routes.

| Figma node | Figma screen | App route/state | Status |
|---|---|---|---|
| 160:5 | Splash / Boot / Loading | `/(tabs)/` boot state | Implemented |
| 160:20 | Auth / Welcome | `/(tabs)/` signed-out welcome | Implemented |
| 160:41 | Auth / Email entry | `/(tabs)/` `signInStep=email` | Implemented |
| 160:63 | Auth / OTP verification | `/(tabs)/` `signInStep=otp` | Implemented |
| 160:85 | Wallet / Preparation | `/(tabs)/` wallet preparation | Implemented |
| 160:120 | Home / Funded | `/(tabs)/` authenticated home | On-chain balance state |
| 160:148 | Home / Zero balance | `/(tabs)/` authenticated home | On-chain zero state |
| 160:176 | Home / Refund ready | `/(tabs)/` activity-driven refund card | Implemented |
| 160:200 | Onboarding / Username | `/onboarding` username step | Implemented |
| 160:222 | Onboarding / Email verification | `/onboarding` email step | Implemented |
| 160:251 | Onboarding / Completion | `/onboarding` completion | Implemented |
| 160:270 | Receive / Share profile | `/receive` | Implemented |
| 160:290 | Profile / Overview | `/profile` | Implemented |
| 160:326 | Settings / Notifications | `/settings/notifications` | Implemented |
| 160:371 | Settings / Privacy | `/settings/privacy` | Implemented |
| 161:571 | Send / Username recipient | `/(tabs)/send` recipient | Implemented |
| 161:595 | Send / Amount | `/(tabs)/send` amount | Implemented |
| 161:612 | Send / Direct review | `/(tabs)/send` review | Implemented |
| 161:643 | Send / Direct receipt | `/(tabs)/send` receipt | Implemented |
| 161:654 | Email payment / Review | `/(tabs)/send` email review | Implemented |
| 161:685 | Send / Processing | `/(tabs)/send` processing | Implemented |
| 161:706 | Email payment / Receipt | `/(tabs)/send` email receipt | Implemented |
| 161:717 | Claim / Invitation | `/claim/[id]` invitation | Implemented |
| 161:741 | Claim / Identity mismatch | `/claim/[id]` mismatch | Implemented |
| 161:758 | Claim / Preparation | `/claim/[id]` processing timeline | Implemented |
| 161:779 | Claim / Receipt | `/claim/[id]` claimed | Implemented |
| 161:787 | Claim / Expired/refunded | `/claim/[id]` terminal state | Implemented |
| 161:818 | Refund / Confirmation | `/refund/[id]` | Implemented |
| 161:832 | Refund / Receipt | `/refund/receipt` | Implemented |
| 161:3534 | Activity / Populated | `/(tabs)/activity` live list | Implemented |
| 161:3553 | Activity / Empty offline | `/(tabs)/activity?view=offline` | Implemented |
| 161:3566 | Transaction / Direct detail | `/transaction/[id]` | Implemented |
| 161:3584 | Transaction / Claim waiting | `/transaction/[id]?preview=waiting` | Implemented |
| 161:3602 | Transaction / Claim claimed | `/transaction/[id]?preview=claimed` | Implemented |
| 161:3620 | Notifications / Populated | `/notifications?view=preview` | Implemented |
| 161:3652 | Notifications / Load error | `/notifications?view=error` | Implemented |
| 161:3663 | Technical details | `/technical-details` | Implemented |
| 161:3811 | Recovery / Reconciling | `/recovery?view=reconciling` | Implemented |
| 161:3833 | System / Required update | `/recovery?view=update` | Implemented |
| 161:3855 | Help / Support | `/help` | Implemented |
| 189:2016 | Email review / Signing rejected | `/(tabs)/send` review error state | Implemented via safe error path |
| 161:3684 | Notifications / Unread mixed | `/notifications?view=preview` + read interaction | Implemented |
| 161:3719 | Notifications / Action required | `/notifications?view=action-required` | Implemented |
| 161:3755 | Notifications / Empty | `/notifications?view=empty` | Implemented |
| 161:3765 | Notifications / Loading | `/notifications?view=loading` | Implemented |
| 161:3776 | Notifications / Offline cached | `/notifications?view=offline` | Implemented |

Android keyboard, Android large-text and handoff frames are used as QA
evidence against the corresponding routes above. Home reads authoritative USDC
`balanceOf(smartAccount.address)` on Arc Testnet; funded and zero states derive
from that value, while RPC failure remains an explicit unavailable state.

## Visual QA status — 2026-07-26

PASS: all 40 numbered product frames and all six named variants were rendered
from the app on the iPhone 16e 390×844 simulator and compared one-by-one with
their 390×844 Figma child frames. QA/sample states are development-only; they
cannot expose fabricated activity, transaction, notification, claim, refund,
or proof data in production. System clock text is treated as OS chrome rather
than app-owned pixel output.
