"use client";

import { paceBand, paceText } from "../../lib/journal";
import {
  blockKinds,
  maxBlocks,
  type BlockKind,
  type Measure,
  type SegmentTarget,
  type WorkoutBlock,
} from "../../lib/workout-plan";

type TargetDraft = { measure: Measure; amount: string; pace: string };
export type BlockDraft = {
  kind: BlockKind;
  repeats: string;
  target: TargetDraft;
  recovery: TargetDraft | null;
  finalRecovery: boolean;
};

const initialTarget = (): TargetDraft => ({
  measure: "metres",
  amount: "",
  pace: "",
});

function targetDraft(target: SegmentTarget): TargetDraft {
  const [fast, slow] = target.pace ?? [];
  const pace =
    fast === undefined
      ? ""
      : paceText(fast) +
        (slow !== undefined && slow !== fast ? `–${paceText(slow)}` : "");
  return {
    measure: target.measure,
    amount: target.measure === "seconds" ? paceText(target.amount) : String(target.amount),
    pace,
  };
}

export function blockDraft(block: WorkoutBlock): BlockDraft {
  return {
    kind: block.kind,
    repeats: String(block.repeats),
    target: targetDraft(block.target),
    recovery: block.recovery ? targetDraft(block.recovery) : null,
    finalRecovery: block.finalRecovery,
  };
}

function parseDuration(amount: string): number {
  const value = amount.trim();
  const clock = value.match(/^(\d{1,3}):([0-5]\d)$/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);

  const quantity = value.match(/^(\d{1,5})\s*(m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)$/i);
  if (quantity) {
    const unit = quantity[2].toLowerCase();
    return Number(quantity[1]) * (unit.startsWith("m") ? 60 : 1);
  }
  throw new Error("Enter a duration like 15:00, 15 min or 75s.");
}

function parseTarget(target: TargetDraft): SegmentTarget {
  const pace = target.pace.trim();
  const band = paceBand(pace);
  if (
    pace &&
    (!/^\d{1,2}:[0-5]\d(?:\s*[-–]\s*\d{1,2}:[0-5]\d)?$/.test(pace) || !band)
  ) {
    throw new Error("Use a split pace like 4:10 or 4:05–4:15 per km.");
  }
  return {
    measure: target.measure,
    amount: target.measure === "seconds" ? parseDuration(target.amount) : Number(target.amount),
    pace: band,
  };
}

export function parseBlock(block: BlockDraft): WorkoutBlock {
  return {
    kind: block.kind,
    repeats: Number(block.repeats),
    target: parseTarget(block.target),
    recovery: block.recovery ? parseTarget(block.recovery) : null,
    finalRecovery: !!block.recovery && block.finalRecovery,
  };
}

function TargetFields({
  target,
  onChange,
}: {
  target: TargetDraft;
  onChange: (target: TargetDraft) => void;
}) {
  return (
    <div className="split-fields">
      <label>
        Measure
        <select
          value={target.measure}
          onChange={(event) =>
            onChange({ ...target, measure: event.target.value as Measure, amount: "" })
          }
        >
          <option value="metres">Distance</option>
          <option value="seconds">Time</option>
        </select>
      </label>
      <label>
        {target.measure === "metres" ? "Metres" : "Time (min:sec)"}
        <input
          inputMode={target.measure === "metres" ? "numeric" : "text"}
          maxLength={target.measure === "metres" ? 6 : 16}
          placeholder={target.measure === "seconds" ? "15:00" : undefined}
          value={target.amount}
          onChange={(event) =>
            onChange({ ...target, amount: event.target.value })
          }
        />
      </label>
      <label>
        Pace /km
        <input
          maxLength={15}
          placeholder="Optional"
          value={target.pace}
          onChange={(event) =>
            onChange({ ...target, pace: event.target.value })
          }
        />
      </label>
    </div>
  );
}

export default function WorkoutSplitEditor({
  day,
  blocks,
  onChange,
}: {
  day: string;
  blocks: BlockDraft[];
  onChange: (blocks: BlockDraft[]) => void;
}) {
  function update(index: number, block: BlockDraft) {
    onChange(
      blocks.map((entry, current) => (current === index ? block : entry)),
    );
  }

  function move(index: number, direction: -1 | 1) {
    const reordered = blocks.slice();
    const target = index + direction;
    [reordered[index], reordered[target]] = [
      reordered[target],
      reordered[index],
    ];
    onChange(reordered);
  }

  return (
    <details className="split-editor">
      <summary>
        {day} planned splits
        {blocks.length > 0 && ` · ${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}`}
      </summary>
      {blocks.map((block, index) => (
        <fieldset key={index} className="split-block">
          <legend>
            {day} block {index + 1}
          </legend>
          <div className="split-fields">
            <label>
              Split type
              <select
                value={block.kind}
                onChange={(event) =>
                  update(index, {
                    ...block,
                    kind: event.target.value as BlockKind,
                  })
                }
              >
                {Object.entries(blockKinds).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Repeats
              <input
                inputMode="numeric"
                maxLength={2}
                value={block.repeats}
                onChange={(event) =>
                  update(index, { ...block, repeats: event.target.value })
                }
              />
            </label>
            <button
              type="button"
              className="action secondary"
              onClick={() =>
                onChange(blocks.filter((_, current) => current !== index))
              }
            >
              Remove block
            </button>
          </div>
          <TargetFields
            target={block.target}
            onChange={(target) => update(index, { ...block, target })}
          />
          {block.recovery ? (
            <>
              <p className="run-meta">Recovery between repeats</p>
              <TargetFields
                target={block.recovery}
                onChange={(recovery) => update(index, { ...block, recovery })}
              />
              <label className="split-check">
                <input
                  type="checkbox"
                  checked={block.finalRecovery}
                  onChange={(event) =>
                    update(index, {
                      ...block,
                      finalRecovery: event.target.checked,
                    })
                  }
                />
                Include recovery after the final repeat
              </label>
              <button
                className="action secondary"
                type="button"
                onClick={() =>
                  update(index, {
                    ...block,
                    recovery: null,
                    finalRecovery: false,
                  })
                }
              >
                Remove recovery
              </button>
            </>
          ) : (
            block.kind === "work" && (
              <button
                className="action"
                type="button"
                onClick={() =>
                  update(index, {
                    ...block,
                    recovery: { measure: "seconds", amount: "", pace: "" },
                  })
                }
              >
                Add recovery
              </button>
            )
          )}
          <div className="inline-actions">
            <button
              className="action secondary"
              type="button"
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              Move earlier
            </button>
            <button
              className="action secondary"
              type="button"
              disabled={index === blocks.length - 1}
              onClick={() => move(index, 1)}
            >
              Move later
            </button>
          </div>
        </fieldset>
      ))}
      <button
        className="action"
        type="button"
        disabled={blocks.length >= maxBlocks}
        onClick={() =>
          onChange([
            ...blocks,
            {
              kind: "work",
              repeats: "1",
              target: initialTarget(),
              recovery: null,
              finalRecovery: false,
            },
          ])
        }
      >
        Add split block
      </button>
    </details>
  );
}
