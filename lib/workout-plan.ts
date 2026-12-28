export const blockKinds = {
  warmup: "Warm-up",
  work: "Work",
  recovery: "Recovery",
  cooldown: "Cool-down",
} as const;
export type BlockKind = keyof typeof blockKinds;
export type Measure = "metres" | "seconds";
export type PaceBand = readonly [number, number];

export type SegmentTarget = {
  measure: Measure;
  amount: number;
  pace: PaceBand | null;
};

export type WorkoutBlock = {
  kind: BlockKind;
  repeats: number;
  target: SegmentTarget;
  recovery: SegmentTarget | null;
  finalRecovery: boolean;
};

export type AssessmentPlan = {
  type: string;
  pace: PaceBand | null;
  blocks: WorkoutBlock[];
};

type PlannedSplit = SegmentTarget & {
  kind: BlockKind;
  block: number;
  rep: number;
};

export const maxBlocks = 12;
export const maxSteps = 100;
const allowedTypes = new Set([
  "easy",
  "recovery",
  "threshold",
  "interval",
  "tempo",
  "steady",
  "long-run",
  "marathon-pace",
  "race",
  "cross-training",
  "rest",
  "other",
]);

export function expandPlan(blocks: WorkoutBlock[]): PlannedSplit[] {
  return blocks.flatMap((block, index) => {
    const steps: PlannedSplit[] = [];
    for (let rep = 1; rep <= block.repeats; rep++) {
      steps.push({ ...block.target, kind: block.kind, block: index + 1, rep });
      if (block.recovery && (rep < block.repeats || block.finalRecovery)) {
        steps.push({
          ...block.recovery,
          kind: "recovery",
          block: index + 1,
          rep,
        });
      }
    }
    return steps;
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function checkedPace(value: unknown): PaceBand | null {
  if (value === null) return null;
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !value.every(
      (seconds) =>
        Number.isInteger(seconds) && seconds >= 120 && seconds <= 1200,
    ) ||
    value[0] > value[1]
  )
    throw new Error("Use a valid target pace.");
  return [value[0], value[1]];
}

function checkedSegment(value: unknown): SegmentTarget {
  const segment = record(value);
  if (
    !segment ||
    (segment.measure !== "metres" && segment.measure !== "seconds") ||
    typeof segment.amount !== "number" ||
    !Number.isInteger(segment.amount) ||
    segment.amount < 1 ||
    segment.amount > (segment.measure === "metres" ? 100000 : 28800)
  ) {
    throw new Error(
      "Each split needs a positive distance in metres or time in seconds.",
    );
  }
  return {
    measure: segment.measure,
    amount: segment.amount,
    pace: checkedPace(segment.pace),
  };
}

export function checkedPlan(value: unknown): AssessmentPlan | null {
  if (value === null) return null;
  const plan = record(value);
  if (
    !plan ||
    typeof plan.type !== "string" ||
    !allowedTypes.has(plan.type) ||
    !Array.isArray(plan.blocks) ||
    plan.blocks.length > maxBlocks
  ) {
    throw new Error("Use a valid session type and up to 12 split blocks.");
  }

  const blocks = plan.blocks.map((value): WorkoutBlock => {
    const block = record(value);
    if (
      !block ||
      typeof block.kind !== "string" ||
      !Object.hasOwn(blockKinds, block.kind) ||
      typeof block.repeats !== "number" ||
      !Number.isInteger(block.repeats) ||
      block.repeats < 1 ||
      block.repeats > 30 ||
      typeof block.finalRecovery !== "boolean"
    ) {
      throw new Error(
        "Each block needs a valid split type and 1 to 30 repeats.",
      );
    }
    return {
      kind: block.kind as BlockKind,
      repeats: block.repeats,
      target: checkedSegment(block.target),
      recovery: block.recovery === null ? null : checkedSegment(block.recovery),
      finalRecovery: block.finalRecovery,
    };
  });
  if (expandPlan(blocks).length > maxSteps)
    throw new Error(
      "Use no more than 100 planned splits including recoveries.",
    );
  return { type: plan.type, pace: checkedPace(plan.pace), blocks };
}

export function describeTarget(target: SegmentTarget) {
  if (target.measure === "metres") {
    return target.amount < 1000
      ? `${target.amount} m`
      : `${target.amount / 1000} km`;
  }
  const minutes = Math.floor(target.amount / 60);
  const seconds = target.amount % 60;
  return minutes
    ? `${minutes} min${seconds ? ` ${seconds} sec` : ""}`
    : `${seconds} sec`;
}
