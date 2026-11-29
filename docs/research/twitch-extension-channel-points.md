# Research: can a Twitch Extension use channel points, and are rewards per channel?

Two questions: (1) can a Twitch Extension trigger or use channel-point rewards,
and (2) must the rewards (and their costs) be the same on every channel that
installs the extension? Researched 2026-11-29. Builds on
[channel-point-reward-titles.md](channel-point-reward-titles.md), which covers
title, prompt and settlement rules.

Each claim is tagged **[verified]** (read in a primary source, linked),
**[community]** (Twitch developer forum answer, no staff badge shown),
**[inference]** (reasoned from verified facts, not tested) or **[unverified]**.
Nothing here was tried against a real channel or extension.

Sources:
- Extensions JS helper reference: <https://dev.twitch.tv/docs/extensions/reference/>
- Bits in Extensions guide: <https://dev.twitch.tv/docs/extensions/bits/>
- Extension front-end Twitch API usage: <https://dev.twitch.tv/docs/extensions/frontend-api-usage/>
- Extension building guide (configuration service): <https://dev.twitch.tv/docs/extensions/building/>
- Helix Channel Points reference: <https://dev.twitch.tv/docs/api/reference/channel-points>
- Helix Extensions reference (Bits products): <https://dev.twitch.tv/docs/api/reference/extensions>
- EventSub channel points types: <https://dev.twitch.tv/docs/eventsub/reference/channel-points>
- OAuth token flows: <https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/>
- Forum threads, linked where used

## TL;DR

1. The extension helper `window.Twitch.ext` has **no channel points API**. Only
   Bits (`bits.getProducts`, `bits.useBits`, ...). **[verified]**
2. A viewer can't redeem a channel-point reward from inside an extension panel or
   overlay. Redemption happens only in Twitch's own channel-points UI. Twitch said
   in 2021 it is "purposefully only allowing Channel Points redemptions in the chat
   UI". **[community, quoting Twitch]** No dev.twitch.tv page documents a way to do it.
   **[verified, absence]**
3. An extension's backend (EBS) can still use channel points like any Helix app:
   create rewards with a broadcaster's user token (`channel:manage:redemptions`),
   listen for redemptions on EventSub, and fulfill or refund them. **[verified for
   the Helix/EventSub rules; inference that the extension's own client ID is the
   OAuth client]**
4. Rewards are **per channel**. Each one is created on one `broadcaster_id`, with
   its own `cost` (1 to 1,000,000,000). So each broadcaster can have different
   costs. **[verified]** Bits products are the opposite: one catalog **per
   extension**, with no channel parameter, so every channel gets the same Bits
   prices. **[verified]**
5. Limits: 50 custom rewards per channel (enabled plus disabled). The broadcaster
   must be Affiliate or Partner (otherwise 403). Only the client ID that created a
   reward can update or delete it, read its redemptions or settle them. **[verified]**

## 1. Extension helper: Bits yes, channel points no

- The helper's namespaces are `actions`, `configuration`, `features`, `bits` and
  `viewer`, plus top-level `onAuthorized`, `onContext`, `send`, `listen` and so on.
  `features` has `isBitsEnabled`, `isChatEnabled` and `isSubscriptionStatusAvailable`.
  Nothing mentions channel points, custom rewards or redemptions. **[verified]**
  <https://dev.twitch.tv/docs/extensions/reference/>
- `bits.useBits(sku)` "redeems a product with the specified SKU". `getProducts()`:
  "Products are returned only if the extension is configured for Bits".
  **[verified]** <https://dev.twitch.tv/docs/extensions/reference/>
- The front end's `helixToken` can reach only "Twitch API endpoints that support
  user access tokens and do not require scopes". "Endpoints that require scopes ...
  are not available with this JWT." **[verified]**
  <https://dev.twitch.tv/docs/extensions/frontend-api-usage/>
  So the front end can't call the channel points endpoints, since they all need a
  `channel:*:redemptions` scope. **[inference]**

### Bits product prices are per extension, not per channel

- You manage Bits products in the Developer Console (the Monetization tab of each
  extension). Amount: "Valid values: 1 - 10000". Price is "a flat rate, regardless
  of the viewer's geographical location." **[verified]**
  <https://dev.twitch.tv/docs/extensions/bits/>
- Helix Get / Update Extension Bits Product: "Gets the list of Bits products that
  belongs to the extension". You need an app access token whose "client ID ... must
  be the extension's client ID". Body fields: `sku`, `cost {amount, type: bits}`,
  `display_name`, `in_development`, `expiration`, `is_broadcast`. There is **no
  `broadcaster_id` or channel field**. **[verified]**
  <https://dev.twitch.tv/docs/api/reference/extensions>
- A broadcaster can't set a product's price. The workaround is to define a set of
  products at fixed prices and let the broadcaster pick among them in the config
  view. Limit: 250 products. A free-form price field is unlikely to pass review.
  **[community]** BarryCarlyon, 2023:
  <https://discuss.dev.twitch.com/t/broadcaster-bits-price-of-a-product/46300>
- A broadcaster can switch Bits off for the extension on their channel ("The
  broadcaster disabled Bits-in-Extensions features for your Extension").
  **[verified]** <https://dev.twitch.tv/docs/extensions/bits/>

## 2. Helix channel points endpoints

All from <https://dev.twitch.tv/docs/api/reference/channel-points>. **[verified]**

| Endpoint | Token / scope | Who may call |
|---|---|---|
| Create Custom Rewards | user token, `channel:manage:redemptions` | any app; the creating app then owns the reward |
| Get Custom Reward | user token, `channel:read:redemptions` or `channel:manage:redemptions` | any app; `only_manageable_rewards=true` returns only "the custom rewards that the app may manage" |
| Update Custom Reward | user token, `channel:manage:redemptions` | "The app used to create the reward is the only app that may update the reward." |
| Delete Custom Reward | user token, `channel:manage:redemptions` | "The app used to create the reward is the only app that may delete it." |
| Get Custom Reward Redemption | user token, `channel:read:redemptions` or `channel:manage:redemptions` | "The app used to create the reward is the only app that may get the redemptions." |
| Update Redemption Status | user token, `channel:manage:redemptions` | "The app used to create the reward is the only app that may update the redemption." |

- Each 403 on the owner-only endpoints reads: "The ID in the Client-Id header must
  match the client ID used to create the custom reward." **[verified]**
- `broadcaster_id` "must match the user ID found in the OAuth token". So each
  channel's broadcaster has to authorize the app once, and the app keeps a token
  per channel. **[verified]**
- `cost`: "The cost of the reward, in Channel Points. The minimum is 1 point and
  the maximum is 1,000,000,000 points." It is a field on each reward, and Update
  can change it. **[verified]** So costs are per reward, and therefore per channel.
  **[inference, direct]**
- "The maximum number of custom rewards per channel is 50, which includes both
  enabled and disabled rewards." **[verified]**
- Every endpoint can return 403 "The broadcaster is not a partner or affiliate."
  **[verified]**
- The endpoints say nothing about extensions. They treat an extension like any
  other app, identified by its Client-Id. **[verified, absence]**

### Can the extension's client ID be the OAuth app?

- Helix's extension endpoints need an app access token whose "client ID ... must
  be the extension's client ID". So an extension's client ID is an OAuth client
  with a secret. **[verified]** <https://dev.twitch.tv/docs/api/reference/extensions>
- The authorization code flow takes "Your app's registered client ID" and returns
  a user access token. **[verified]**
  <https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/>
- Community answers say an extension's EBS gets broadcaster tokens this way. You
  set a redirect URI and client secret in the extension's settings and "have the
  Extension get the appropriate scopes on a token from the broadcaster to create
  Channel Points rewards on their channel, and then have your EBS listen for
  redemptions". **[community]**
  <https://discuss.dev.twitch.com/t/use-channel-points-in-twitch-extensions/51777>,
  <https://discuss.dev.twitch.com/t/ebs-auth-client-credentials/13620>
- No dev.twitch.tv page we found spells out "extension client ID + broadcaster
  token creates rewards". **[unverified]** It follows from the rules above, and
  Sound Alerts is cited as an extension that does it. **[community]**
  <https://discuss.dev.twitch.com/t/channel-points-and-extensions/35415>
- Ownership follows the client ID. Rewards created under the extension's client ID
  can be managed only by the extension's client ID, not by some other app of the
  same developer. **[inference from the 403 rule]**

## 3. EventSub

From <https://dev.twitch.tv/docs/eventsub/reference/channel-points>. **[verified]**

- `channel.channel_points_custom_reward_redemption.add` (v1): "A user has redeemed
  a custom channel points reward on the specified channel." Condition:
  `broadcaster_user_id` (required), `reward_id` (optional, "to only receive
  notifications for a specific reward"). `event.reward.cost` is "The reward cost".
  Status is fulfilled if the reward skips the request queue, otherwise unfulfilled.
- `channel.channel_points_custom_reward_redemption.update` (v1): the status changed
  to fulfilled or canceled. You get one notification per redemption.
- `channel.channel_points_custom_reward.add` / `.update` / `.remove` (v1): a reward
  was created, changed or removed. Useful for noticing when a broadcaster edits a
  cost or deletes a reward in the dashboard.
- Authorization for all of them: a user token with `channel:read:redemptions` or
  `channel:manage:redemptions`, or an app token where the broadcaster has granted
  that scope earlier. "The User ID associated with the token must match the
  broadcaster_user_id in the event's condition."
- Channel Points Automatic Reward Redemption Add (v2) also exists, for Twitch's
  built-in rewards. **[verified]** <https://dev.twitch.tv/docs/eventsub/reference/>
- EventSub says nothing about a creator-only rule. Whether a subscription delivers
  redemptions of rewards another app created isn't stated. **[unverified]** It
  doesn't matter here, because the game only needs its own rewards.
- PubSub (the old redemption topic) is gone, so use EventSub. **[community]**
  <https://discuss.dev.twitch.com/t/question-about-first-exstention/46791>

## 4. Redeeming from inside an extension: no

- No helper call or Helix endpoint spends a viewer's points. All the APIs above act
  as the broadcaster. **[verified, absence]**
- "The only way to use Channel Points is through the user interacting with Channel
  Points redemption system on the Twitch Channel." That post quotes Twitch's 2021
  UserVoice answer: "we are purposefully only allowing Channel Points redemptions
  in the chat UI". **[community, quoting Twitch]** The UserVoice page itself wasn't
  checked.
  <https://discuss.dev.twitch.com/t/use-channel-points-in-twitch-extensions/51777>
- "No, there's no way for you to force users to spend channel points." The viewer
  has to click the reward in the list themselves. "No, you can't hide rewards from
  the list." **[community]**
  <https://discuss.dev.twitch.com/t/question-about-first-exstention/46791>
- Policy: channel points must not be turned into anything of real-world value, for
  example points to a custom currency to prizes. **[community]**
  <https://discuss.dev.twitch.com/t/channel-points-policy/36709> This doesn't touch
  the race, which only triggers on-stream effects. **[inference]**

## 5. Implication for this project

- A Rhino Race extension can't offer a "redeem Kirov" button. The panel can at most
  show which channel-point rewards exist and what they do, and point viewers to the
  native picker. Paying from inside the panel is possible only with Bits, at prices
  fixed for the whole extension (broadcasters pick from preset SKUs). **[inference]**
- The extension's EBS can create the game's rewards (`Kirov`, `Desolator`,
  `Chronosphere`) on each installing channel with that broadcaster's token. Each
  broadcaster chooses their own `cost`, cooldown and limits, at creation or later
  through Update. The EBS settles redemptions as the Twitch-direct source in
  [ADR 0008](../adr/0008-streamer-bot-or-twitch-direct.md) does, but under the
  extension's client ID. **[inference]**
- Caveat: rewards created by the desktop game's Twitch-direct client ID and by the
  extension's client ID belong to different apps. Neither can update or refund the
  other's rewards. Pick one owner per channel, or the second one gets 400
  duplicate-title errors and can't adopt the first one's rewards.
  **[inference from the 403 and unique-title rules]**
- Needs an EBS (server) per the EventSub rules, and the channel must be Affiliate
  or Partner. **[verified]**
