import type {
  TrainingInsightTone,
  WeeklyTrainingAssessment,
} from "../../lib/training-intelligence";

type WeeklyTrainingVerdictProps = {
  assessment: WeeklyTrainingAssessment;
  weekLabel: string;
  phaseLabel: string;
};

function getToneClass(tone: TrainingInsightTone) {
  if (tone === "positive") return "tone-positive";
  if (tone === "warning") return "tone-warning";
  if (tone === "critical") return "tone-critical";
  return "tone-neutral";
}

function formatDistance(value: number | null) {
  return value === null ? "N/A" : `${value.toFixed(1)} km`;
}

export default function WeeklyTrainingVerdict({
  assessment,
  weekLabel,
  phaseLabel,
}: WeeklyTrainingVerdictProps) {
  const sessionScale = Math.max(assessment.dueSessionCount, 1);
  const reviewedCount =
    assessment.completedSessionCount +
    assessment.partialSessionCount +
    assessment.missedSessionCount;
  const distanceProgress = Math.max(
    0,
    Math.min(assessment.distanceCompletionPercentage ?? 0, 100)
  );
  const strength = assessment.strengths[0] ?? null;
  const concern = assessment.concerns[0] ?? null;
  const plannedDistance =
    assessment.plannedDistanceKm === null
      ? "No measurable weekly target"
      : `${formatDistance(assessment.completedDistanceKm)} of approximately ${formatDistance(
          assessment.plannedDistanceKm
        )} planned for the full week`;
  const dueDistance =
    assessment.duePlannedDistanceKm === null
      ? "No measurable distance is due yet"
      : `Approximately ${formatDistance(
          assessment.duePlannedDistanceKm
        )} was due by today; upcoming sessions are excluded from the verdict`;

  return (
    <section className="surface-card weekly-verdict-card">
      <header className="weekly-verdict-header">
        <div>
          <p className="section-label">Training intelligence</p>
          <h2>Weekly training verdict</h2>
          <div className="weekly-meta">
            <span>{weekLabel}</span>
            <i aria-hidden="true" />
            <span>{phaseLabel}</span>
          </div>
        </div>

        <div className={`headline-verdict ${getToneClass(assessment.tone)}`}>
          {assessment.label}
        </div>
      </header>

      <p className="weekly-summary">{assessment.summary}</p>

      <div className="weekly-visual-grid">
        <article className="progress-panel">
          <div className="panel-heading">
            <div>
              <span>Session execution</span>
              <strong>
                {assessment.completedSessionCount} of{" "}
                {assessment.dueSessionCount} complete
              </strong>
            </div>
            <small>{reviewedCount} reviewed</small>
          </div>

          <div className="session-progress" aria-label="Session execution">
            <i
              className="session-completed"
              style={{
                width: `${
                  (assessment.completedSessionCount / sessionScale) * 100
                }%`,
              }}
            />
            <i
              className="session-partial"
              style={{
                width: `${
                  (assessment.partialSessionCount / sessionScale) * 100
                }%`,
              }}
            />
            <i
              className="session-missed"
              style={{
                width: `${
                  (assessment.missedSessionCount / sessionScale) * 100
                }%`,
              }}
            />
          </div>

          <div className="progress-legend">
            <span><i className="dot-completed" />{assessment.completedSessionCount} complete</span>
            <span><i className="dot-partial" />{assessment.partialSessionCount} partial</span>
            <span><i className="dot-missed" />{assessment.missedSessionCount} missed</span>
          </div>
        </article>

        <article className="progress-panel">
          <div className="panel-heading">
            <div>
              <span>Full-week distance progress</span>
              <strong>{formatDistance(assessment.completedDistanceKm)}</strong>
            </div>
            <b>
              {assessment.distanceCompletionPercentage === null
                ? "N/A"
                : `${assessment.distanceCompletionPercentage}%`}
            </b>
          </div>

          <div className="distance-progress" aria-label="Distance completion">
            <i style={{ width: `${distanceProgress}%` }} />
          </div>
          <small className="distance-context">{plannedDistance}</small>
          <small className="distance-context">{dueDistance}</small>
        </article>
      </div>

      <div className="weekly-focus-grid">
        <article className="focus-card focus-positive">
          <span>Strongest signal</span>
          <strong>{strength?.title ?? "More evidence needed"}</strong>
          <p>
            {strength?.detail ??
              "Complete and review more sessions to establish the week's strongest signal."}
          </p>
        </article>

        <article
          className={`focus-card ${
            concern ? "focus-warning" : "focus-positive"
          }`}
        >
          <span>{concern ? "Watch this" : "Current outlook"}</span>
          <strong>{concern?.title ?? "No material concern"}</strong>
          <p>
            {concern?.detail ??
              "The available evidence does not currently highlight a significant problem."}
          </p>
        </article>
      </div>

      <style jsx>{`
        .weekly-verdict-card {
          padding: 24px;
          color: #ffffff;
          border-color: rgba(96, 165, 250, 0.18);
          background:
            radial-gradient(
              circle at 100% 0,
              rgba(37, 99, 235, 0.2),
              transparent 38%
            ),
            linear-gradient(145deg, #0b2f67, #071a38 72%);
          box-shadow: 0 18px 42px rgba(2, 12, 27, 0.16);
        }
        .weekly-verdict-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 24px;
        }
        .weekly-verdict-header h2 {
          margin: 5px 0 0;
          color: #ffffff;
          font-size: 24px;
          font-weight: 760;
          letter-spacing: -0.035em;
        }
        .weekly-meta {
          margin-top: 11px;
          display: flex;
          align-items: center;
          gap: 9px;
          color: rgba(255, 255, 255, 0.58);
          font-size: 11px;
          font-weight: 650;
        }
        .weekly-meta i {
          width: 4px;
          height: 4px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.28);
        }
        .headline-verdict {
          min-width: 132px;
          padding: 15px 17px;
          border-radius: 14px;
          font-size: 12px;
          font-weight: 760;
          letter-spacing: 0.06em;
          text-align: center;
          text-transform: uppercase;
        }
        .headline-verdict.tone-positive { color: #166534; background: #dcfce7; }
        .headline-verdict.tone-neutral { color: #1d4ed8; background: #dbeafe; }
        .headline-verdict.tone-warning { color: #92400e; background: #fef3c7; }
        .headline-verdict.tone-critical { color: #b91c1c; background: #fee2e2; }
        .weekly-summary {
          margin: 20px 0 0;
          padding: 15px 17px;
          border: 1px solid rgba(125, 211, 252, 0.12);
          border-radius: 13px;
          color: rgba(255, 255, 255, 0.78);
          background: rgba(255, 255, 255, 0.055);
          font-size: 13px;
          line-height: 1.6;
        }
        .weekly-visual-grid,
        .weekly-focus-grid {
          margin-top: 14px;
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 14px;
        }
        .progress-panel {
          padding: 18px;
          border: 1px solid rgba(125, 211, 252, 0.12);
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.055);
        }
        .panel-heading {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 16px;
        }
        .panel-heading span,
        .focus-card > span {
          color: rgba(255, 255, 255, 0.58);
          font-size: 9px;
          font-weight: 760;
          letter-spacing: 0.07em;
          text-transform: uppercase;
        }
        .panel-heading strong {
          margin-top: 6px;
          display: block;
          color: #ffffff;
          font-size: 19px;
          font-weight: 780;
          letter-spacing: -0.03em;
        }
        .panel-heading small {
          color: rgba(255, 255, 255, 0.58);
          font-size: 10px;
          font-weight: 700;
        }
        .panel-heading b {
          color: var(--colour-blue-700);
          font-size: 22px;
        }
        .session-progress,
        .distance-progress {
          height: 10px;
          margin-top: 18px;
          display: flex;
          overflow: hidden;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.12);
        }
        .session-progress i,
        .distance-progress i { display: block; height: 100%; }
        .session-completed,
        .distance-progress i { background: #16a34a; }
        .session-partial { background: #f59e0b; }
        .session-missed { background: #dc2626; }
        .progress-legend {
          margin-top: 12px;
          display: flex;
          flex-wrap: wrap;
          gap: 8px 15px;
        }
        .progress-legend span {
          display: flex;
          align-items: center;
          gap: 6px;
          color: rgba(255, 255, 255, 0.58);
          font-size: 10px;
          font-weight: 650;
        }
        .progress-legend i {
          width: 7px;
          height: 7px;
          border-radius: 999px;
        }
        .dot-completed { background: #16a34a; }
        .dot-partial { background: #f59e0b; }
        .dot-missed { background: #dc2626; }
        .distance-context {
          margin-top: 12px;
          display: block;
          color: rgba(255, 255, 255, 0.58);
          font-size: 10px;
          line-height: 1.5;
        }
        .focus-card {
          padding: 16px 18px;
          border: 1px solid rgba(125, 211, 252, 0.12);
          border-radius: 13px;
        }
        .focus-card strong {
          margin-top: 7px;
          display: block;
          color: #ffffff;
          font-size: 13px;
          font-weight: 750;
        }
        .focus-card p {
          margin: 6px 0 0;
          color: rgba(255, 255, 255, 0.62);
          font-size: 11px;
          line-height: 1.5;
        }
        .focus-positive {
          border-color: rgba(34, 197, 94, 0.38);
          background: rgba(22, 163, 74, 0.13);
        }
        .focus-warning {
          border-color: rgba(245, 158, 11, 0.38);
          background: rgba(217, 119, 6, 0.13);
        }
        @media (max-width: 900px) {
          .weekly-visual-grid,
          .weekly-focus-grid { grid-template-columns: 1fr; }
        }
        @media (max-width: 620px) {
          .weekly-verdict-header { flex-direction: column; }
          .headline-verdict { width: 100%; }
        }
      `}</style>
    </section>
  );
}
