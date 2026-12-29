import { duration, formatNumber, labelType, paceText, perKm, type Assessment } from "./journal";
import type { StravaRun, StravaSplit } from "./strava-activity";
import type { AssessmentPlan } from "./workout-plan";

export function summariseStravaRun(run: StravaRun, splits: StravaSplit[], plan: AssessmentPlan | null): Assessment {
  const overallPace = perKm(run.distanceMeters, run.movingSeconds);
  const comparablePaces = splits.flatMap((split) => {
    const pace = perKm(split.distanceMetres, split.movingSeconds);
    return split.distanceMetres >= 950 && split.distanceMetres <= 1050 &&
      pace !== null && Number.isFinite(pace) ? [Math.round(pace)] : [];
  });
  const paceSpread = comparablePaces.length > 1
    ? Math.max(...comparablePaces) - Math.min(...comparablePaces)
    : null;
  const heart = run.averageHeartRate != null && run.averageHeartRate > 0
    ? ` with an average heart rate of ${Math.round(run.averageHeartRate)} bpm`
    : "";
  const overview = `${formatNumber(run.distanceMeters / 1000)} km in ${duration(run.movingSeconds)}${overallPace === null ? "" : ` at ${paceText(overallPace)}/km`}${heart}.`;
  const pacing = paceSpread !== null
    ? ` Your kilometre splits ranged from ${paceText(Math.min(...comparablePaces))} to ${paceText(Math.max(...comparablePaces))}/km, a spread of ${paceSpread} sec/km.`
    : "";

  const planNotes: string[] = [];
  if (plan) {
    const goal = plan.durationSeconds;
    if (goal) {
      const [min, max] = goal;
      const target = min === max ? duration(min) : `${duration(min)}–${duration(max)}`;
      const delta = run.movingSeconds < min ? min - run.movingSeconds : run.movingSeconds - max;
      const result = delta <= 0
        ? "The moving time met that target."
        : `The moving time was ${duration(delta)} ${run.movingSeconds < min ? "short of" : "over"} that target.`;
      planNotes.push(`The plan called for ${target} of running. ${result}`);
    } else {
      planNotes.push(`The selected plan was ${labelType(plan.type).toLowerCase()}.`);
    }
    if (plan.blocks.length) {
      planNotes.push("Compare the recorded laps with the planned reps and recoveries to judge the work intervals.");
    } else if (plan.pace && overallPace !== null) {
      const [fast, slow] = plan.pace;
      const expected = fast === slow ? paceText(fast) : `${paceText(fast)}–${paceText(slow)}`;
      const change = overallPace < fast ? "faster than" : overallPace > slow ? "slower than" : "within";
      if (fast === slow && Math.round(overallPace) === fast) {
        planNotes.push(`Your average pace matched the ${expected}/km target.`);
      } else {
        planNotes.push(`Your average pace was ${change} the ${expected}/km target.`);
      }
    }
  }
  return {
    title: paceSpread === null ? "Run at a glance" : paceSpread <= 8 ? "Even kilometre splits" : "Pace varied across the run",
    evidence: overview + pacing,
    meaning: planNotes.join(" ") || "The splits describe how evenly you paced this run. Terrain and perceived effort also matter when judging the session.",
    next: plan?.blocks.length
      ? "Compare the pace of the first and last work rep on your next comparable session."
      : "Compare pace and effort on the same route when you repeat this session.",
  };
}
