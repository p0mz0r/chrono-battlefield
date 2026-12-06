# Research: pausing a channel-point reward from a Streamer.bot C# action

For #253: the settle action (`src/chat/settleAction.cs`) pauses the Tesla and Magnetron rewards while their global
cooldown runs. Researched 2026-12-01 in the Streamer.bot C# API docs; nothing here was tried against a real channel yet.

Each claim is tagged **[verified]** (read in a primary source, linked) or **[inference]** (reasoned, not tested).

## Methods

| Call | Signature | Source |
|---|---|---|
| Pause | `public void PauseReward(string rewardId)`: "Pause a Twitch Channel Point Reward, owned by Streamer.bot" **[verified]** | <https://docs.streamer.bot/api/csharp/methods/twitch/channel-reward/pause-reward> |
| Unpause | `public void UnPauseReward(string rewardId)` **[verified]** | <https://docs.streamer.bot/api/csharp/methods/twitch/channel-reward/un-pause-reward> |
| List | `public List<TwitchReward> TwitchGetRewards()`: "Returns a list of Twitch Reward"; its example reads `reward.Id`, `reward.Title`, `reward.Cost` **[verified]** | <https://docs.streamer.bot/api/csharp/methods/twitch/channel-reward/twitch-get-rewards> |

No minimum Streamer.bot version is stated on any of the three pages **[verified]**.

## What follows

- Pause and unpause return nothing, so the action can't tell a refusal from success; it logs the request only **[verified]** (return type `void`).
- "Owned by Streamer.bot" matches the fulfil and refund calls: the rewards must be made with Streamer.bot's Create Reward button, as `docs/streamer-bot-action.md` already asks **[inference]**.
- The action finds the reward by title through `TwitchGetRewards`, so a cooldown started by an extension press can pause a reward nobody has redeemed yet, when the game doesn't know its ID **[inference]**.
