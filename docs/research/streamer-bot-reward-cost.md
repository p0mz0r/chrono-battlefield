# Changing a channel-point reward's cost through Streamer.bot

For [#284](https://github.com/p0mz0r/chrono-battlefield/issues/284): what a Streamer.bot C# action can do to the game's
rewards, so setup can change their cost on the Streamer.bot chat source. Read 2026-12-04.

## Sources

- `UpdateRewardCost`: <https://docs.streamer.bot/api/csharp/methods/twitch/channel-reward/update-reward-cost>
- `TwitchGetRewards`: <https://docs.streamer.bot/api/csharp/methods/twitch/channel-reward/twitch-get-rewards>
- `TwitchReward` class: <https://docs.streamer.bot/api/csharp/classes/twitch-reward>
- Twitch, Update Custom Reward: <https://dev.twitch.tv/docs/api/reference/#update-custom-reward>

## Findings

1. `public void UpdateRewardCost(string rewardId, int cost, bool additive = false)`. It returns `void`, so the action
   can't tell whether Twitch took the change. The docs don't describe `additive`; the game passes the absolute cost and
   leaves it at its default. **[documented signature; `additive` meaning undocumented]**
2. `public List<TwitchReward> TwitchGetRewards()`, no parameters. The docs' example reads `reward.Id`, `reward.Title`
   and `reward.Cost`. **[documented]**
3. `TwitchReward` (namespace `Streamer.bot.Plugin.Interface`) has `Id`, `Title`, `Group`, `Prompt`, `Cost` (int),
   `InputRequired`, `BackgroundColor`, `Paused`, `Enabled` and `IsOurs`. `IsOurs` is undocumented; most likely
   "created by Streamer.bot" (see [channel-point-reward-titles.md](channel-point-reward-titles.md)). **[documented
   properties; `IsOurs` inference]**
4. Neither method page says it works only on rewards Streamer.bot created. Twitch lets only the app that created a
   reward update it, so `UpdateRewardCost` on a reward made in Twitch's dashboard presumably fails silently.
   **[inference from Twitch's rule]**
5. Neither page states a minimum Streamer.bot version. The settle action was verified on 1.0.7; the cost call is not
   verified against a live Streamer.bot yet. **[unverified]**
6. The docs list no C# method to create or delete a reward, so making and deleting rewards stays with the operator's
   Create Reward button. **[documented by absence]**

## Consequences for the game

- The settle action gets `outcome: "cost"` with `reward` (title) and `cost`. It finds the reward by title, trimmed and
  ignoring case, like the game's redemption match, and calls `UpdateRewardCost`.
- `DoAction` sends nothing back, so setup shows the cost last set from the game and asks the operator to check Twitch.
