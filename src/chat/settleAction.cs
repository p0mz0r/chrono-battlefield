using System;

// "Rhino Race settle" (docs/streamer-bot-action.md): the game calls it through DoAction once per redemption, and when
// the operator changes a reward's cost in setup. All three calls work only on rewards created in Streamer.bot.
public class CPHInline
{
	public bool Execute()
	{
		CPH.TryGetArg("rewardId", out string rewardId);
		CPH.TryGetArg("redemptionId", out string redemptionId);
		CPH.TryGetArg("reward", out string reward);
		CPH.TryGetArg("outcome", out string outcome);
		if (outcome == "cost") return SetCost(reward);
		bool done;
		if (outcome == "fulfilled") done = CPH.TwitchRedemptionFulfill(rewardId, redemptionId);
		else if (outcome == "refunded") done = CPH.TwitchRedemptionCancel(rewardId, redemptionId);
		else
		{
			CPH.LogWarn($"Rhino Race settle: unknown outcome '{outcome}' for {reward} {redemptionId}");
			return false;
		}
		if (done) CPH.LogInfo($"Rhino Race settle: {reward} {redemptionId} {outcome}");
		else CPH.LogWarn($"Rhino Race settle: Twitch refused {outcome} for {reward} {redemptionId} (reward not created in Streamer.bot?)");
		return done;
	}

	// Found by title, as the game matches redemptions: trimmed, ignoring case. UpdateRewardCost returns nothing, so
	// setup asks the operator to check the cost on Twitch.
	bool SetCost(string reward)
	{
		// A JSON number may arrive as a long: convert whatever came.
		CPH.TryGetArg("cost", out object raw);
		int cost = raw == null ? 0 : Convert.ToInt32(raw);
		string title = (reward ?? "").Trim();
		if (cost < 1)
		{
			CPH.LogWarn($"Rhino Race settle: no cost given for {title}");
			return false;
		}
		var found = CPH.TwitchGetRewards().Find(r => string.Equals((r.Title ?? "").Trim(), title, StringComparison.OrdinalIgnoreCase));
		if (found == null)
		{
			CPH.LogWarn($"Rhino Race settle: no reward titled {title} to set the cost of");
			return false;
		}
		CPH.UpdateRewardCost(found.Id, cost);
		CPH.LogInfo($"Rhino Race settle: {title} cost set to {cost}");
		return true;
	}
}
