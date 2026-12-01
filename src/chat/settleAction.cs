using System;

// "Rhino Race settle" (docs/streamer-bot-action.md): the game calls it through DoAction once per redemption, and to
// pause or unpause a reward while its cooldown runs. All of these work only on rewards created in Streamer.bot.
public class CPHInline
{
	public bool Execute()
	{
		CPH.TryGetArg("rewardId", out string rewardId);
		CPH.TryGetArg("redemptionId", out string redemptionId);
		CPH.TryGetArg("reward", out string reward);
		CPH.TryGetArg("outcome", out string outcome);
		if (outcome == "paused" || outcome == "unpaused")
		{
			// By title, as the game matches redemptions: it may not know the reward's ID yet.
			var found = CPH.TwitchGetRewards()?.Find(r => string.Equals(r.Title?.Trim(), reward?.Trim(), StringComparison.OrdinalIgnoreCase));
			if (found == null)
			{
				CPH.LogWarn($"Rhino Race settle: no reward titled '{reward}' to set {outcome}");
				return false;
			}
			if (outcome == "paused") CPH.PauseReward(found.Id);
			else CPH.UnPauseReward(found.Id);
			CPH.LogInfo($"Rhino Race settle: {reward} {outcome}");
			return true;
		}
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
}
