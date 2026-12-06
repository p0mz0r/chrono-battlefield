# Streamer.bot settle action

On the Streamer.bot chat source ([ADR 0008](adr/0008-streamer-bot-or-twitch-direct.md)), the game settles each redemption, and changes a reward's cost from setup, by sending `DoAction` over Streamer.bot's WebSocket to one action the operator imports. This is the contract that action must meet (`src/chat/streamerBot.ts`).

## The request

```json
{
  "request": "DoAction",
  "id": "rhino-settle-<redemptionId>",
  "action": { "name": "Rhino Race settle" },
  "args": { "redemptionId": "…", "rewardId": "…", "reward": "Magnetron", "outcome": "fulfilled" }
}
```

The action is found by its **name**, `Rhino Race settle`, so the import must keep that name.

| Argument | Value |
|---|---|
| `redemptionId` | The Twitch redemption ID, from the `RewardRedemption` event's `id` (`redemptionId` in older Streamer.bot versions). |
| `rewardId` | The Twitch reward ID, from the event's `reward.id`. |
| `reward` | The reward title as Twitch sent it, for logs only. |
| `outcome` | `fulfilled` when the paid event landed; `refunded` when it fizzled, was still waiting at race end, arrived outside a race or is switched off in race setup. |

The action should mark the redemption fulfilled (C# `TwitchRedemptionFulfill`, or the Update Redemption Status sub-action) or cancel it, which refunds the points (`TwitchRedemptionCancel`). Both work only on rewards created in Streamer.bot.

Cheers are never settled, and YouTube and Kick paid events are ignored.

## Changing a reward's cost

Setup's Channel-point rewards section ([#284](https://github.com/p0mz0r/chrono-battlefield/issues/284)) sends the same action a cost instruction:

```json
{
  "request": "DoAction",
  "id": "rhino-cost-tesla",
  "action": { "name": "Rhino Race settle" },
  "args": { "reward": "Tesla", "outcome": "cost", "cost": 300 }
}
```

The action finds the reward by title (trimmed, ignoring case, as the game matches redemptions) through `CPH.TwitchGetRewards()` and calls `CPH.UpdateRewardCost(id, cost)` ([research](research/streamer-bot-reward-cost.md)). `UpdateRewardCost` returns nothing and `DoAction` sends nothing back, so the game can't read the live cost: setup shows the cost last set from it, says the change was sent, and asks the operator to check it on Twitch. An action imported before this logs the unknown `outcome` and changes nothing, so operators re-import it. Making and deleting rewards stays with the operator, in Streamer.bot.

## Pausing a reward

The Tesla strike and the Magnetron have a 30 s cooldown shared by the whole chat ([#251](https://github.com/p0mz0r/chrono-battlefield/issues/251)). While it runs, the game pauses that reward on Twitch through the same action, and unpauses it when it ends ([#253](https://github.com/p0mz0r/chrono-battlefield/issues/253)):

```json
{
  "request": "DoAction",
  "id": "rhino-pause-tesla",
  "action": { "name": "Rhino Race settle" },
  "args": { "reward": "Tesla", "outcome": "paused" }
}
```

`outcome` is `paused` or `unpaused`; there is no `redemptionId` or `rewardId`. The action finds the reward by title among the channel's rewards (C# `TwitchGetRewards`, trimmed, ignoring case), since the game learns a reward's ID only from a redemption and an extension press can start a cooldown before anyone redeemed it. It then calls `PauseReward` or `UnPauseReward` ([research](research/streamer-bot-pause-reward.md)).

As with Twitch direct, a reward is paused only during a real race (not a trial race) with its switch on in race setup, so a race that ends mid-cooldown unpauses it. The game sends these only for rewards it knows were made. It tells Streamer.bot each reward's state on every connection, which unpauses one a crash left paused, and unpauses any paused reward when the page goes away or the chat source closes. A redemption that arrives during a cooldown anyway is still refunded. An action imported before this change logs an unknown `outcome` warning for these requests and pauses nothing, so redemptions during a cooldown are refunded as before; re-importing it from setup's Streamer.bot step adds the pause.

## The shipped action

The action is one Execute C# Code sub-action, with no trigger, in `src/chat/settleAction.cs`. Its import string, `src/chat/settleAction.sb`, is built from that file by `node tools/streamer-bot-action.mjs`; rerun it after any change to the C#, and a test fails until you do. Install setup (`F2`) shows the string for copying, and the operator pastes it into Streamer.bot's Import. A refusal from Twitch, an unknown `outcome` or a reward title it can't find is logged as a warning in Streamer.bot's log. Settling was verified on Streamer.bot 1.0.7 against real redemptions: one refunded outside a race, one fulfilled when its Chronosphere landed. Pausing is not yet verified against a real channel.

## Reward titles

Decided in [#102](https://github.com/p0mz0r/chrono-battlefield/issues/102) ([research](research/channel-point-reward-titles.md)); the strings live in `REWARDS` in `src/race/race.ts`, and setup (`F2`) lists them for copying in its Streamer.bot step when Streamer.bot is picked. The one reward is `Magnetron` ([#226](https://github.com/p0mz0r/chrono-battlefield/issues/226)); the other paid events are cheers only ([#184](https://github.com/p0mz0r/chrono-battlefield/issues/184)). Streamer.bot can't tell the game which rewards exist, so between races the game shows a popup with the title, prompt and a suggested price until the operator says they made it or a redemption of it comes in. The operator must create the rewards with Streamer.bot's Create Reward button, since only rewards Streamer.bot created can be fulfilled or refunded.

A redemption reaches the game only if its reward title matches one of these after trimming and ignoring case; inner spacing must match exactly. Any other title is ignored: no settlement, no feed line, no hype.

The paid events used to have rewards titled Kirov, Desolator and Chronosphere (`RETIRED_REWARDS`). Streamer.bot made them, so only the streamer can delete them there; setup's Streamer.bot step asks them to. Until they do, the game refunds every redemption of those titles at once, through this action.

## Connection

The game connects to `ws://127.0.0.1:8080/` (Streamer.bot's defaults) and subscribes to `Twitch.ChatMessage`, `Twitch.RewardRedemption`, `Twitch.Cheer`, `YouTube.Message` and `Kick.ChatMessage`. A WebSocket password with "Enforce" is not supported yet. If the connection drops, the "chat offline" marker shows and the game retries after 1, 2, 4 … up to 30 seconds; settlements made meanwhile go out once it is back.

Unsettled redemptions are kept in the browser's storage. If the page reloads before one is settled, the race it was for is gone, so the game refunds it once it reaches Streamer.bot again. One whose event landed just before the reload is refunded too.
