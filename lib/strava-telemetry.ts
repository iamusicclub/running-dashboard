import type { StravaRun, StravaSplit } from "./strava-activity";
import { expandPlan, type AssessmentPlan } from "./workout-plan";

const generalFields = {
  elapsed_time: "elapsedSeconds",
  average_speed: "averageSpeedMetresPerSecond",
  max_speed: "maxSpeedMetresPerSecond",
  max_heartrate: "maximumHeartRateBpm",
  average_cadence: "averageRecordedCadence",
  max_cadence: "maximumRecordedCadence",
  average_watts: "averagePowerWatts",
  max_watts: "maximumPowerWatts",
  weighted_average_watts: "weightedAveragePowerWatts",
  kilojoules: "workKilojoules",
  calories: "calories",
  average_temp: "averageTemperatureC",
  suffer_score: "relativeEffort",
  perceived_exertion: "recordedPerceivedExertion",
} as const;

const lapFields = {
  elapsed_time: "elapsedSeconds",
  average_cadence: "averageRecordedCadence",
  max_cadence: "maximumRecordedCadence",
  average_heartrate: "averageHeartRateBpm",
  max_heartrate: "maximumHeartRateBpm",
  average_watts: "averagePowerWatts",
  max_watts: "maximumPowerWatts",
  max_speed: "maxSpeedMetresPerSecond",
  total_elevation_gain: "elevationGainMetres",
} as const;

const sampledMetrics = {
  heartrate: "heartRateBpm",
  watts: "powerWatts",
  cadence: "recordedCadence",
  velocity_smooth: "speedMetresPerSecond",
  grade_smooth: "gradePercent",
  temp: "temperatureC",
} as const;

export const streamKeys = [
  "time",
  "distance",
  "moving",
  "altitude",
  ...Object.keys(sampledMetrics),
].join(",");
type StreamKey =
  "time" | "distance" | "moving" | "altitude" | keyof typeof sampledMetrics;
type Streams = Partial<Record<StreamKey, { data?: unknown[] }>>;
type RawMetric = Record<string, unknown>;
type Zone = { type?: unknown; distribution_buckets?: unknown };

export type StravaTelemetry = {
  detail: RawMetric;
  laps: RawMetric[];
  streams: unknown;
  zones: unknown;
};

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function rounded(value: number, decimals = 0) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
function pace(distance: unknown, seconds: unknown) {
  const metres = number(distance),
    time = number(seconds);
  return metres !== null && metres > 0 && time !== null && time > 0
    ? rounded((time * 1000) / metres)
    : null;
}
function metrics(raw: RawMetric, fields: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([field, label]) => {
      const value = number(raw[field]);
      return value === null ? [] : [[label, rounded(value, 2)]];
    }),
  );
}
function capped<T>(entries: T[], max: number) {
  return entries.length <= max
    ? entries
    : [...entries.slice(0, max / 2), ...entries.slice(-max / 2)];
}

function readStreams(raw: unknown): Streams {
  if (!raw || typeof raw !== "object") return {};
  if (Array.isArray(raw)) {
    return Object.fromEntries(
      raw
        .filter((item) => typeof item?.type === "string")
        .map((item) => [item.type, item]),
    );
  }
  return raw as Streams;
}
function data(streams: Streams, key: StreamKey) {
  const values = streams[key]?.data;
  return Array.isArray(values) ? values : [];
}

function sampleStats(
  streams: Streams,
  first: number,
  last: number,
  alignedCount?: number,
) {
  return Object.fromEntries(
    Object.entries(sampledMetrics).flatMap(([source, label]) => {
      const values = data(streams, source as StreamKey);
      if (alignedCount !== undefined && values.length !== alignedCount)
        return [];
      let count = 0,
        total = 0,
        low = Infinity,
        high = -Infinity;
      for (let index = first; index < Math.min(last, values.length); index++) {
        const sample = number(values[index]);
        if (sample === null || (source === "heartrate" && sample <= 0))
          continue;
        total += sample;
        count++;
        low = Math.min(low, sample);
        high = Math.max(high, sample);
      }
      return count
        ? [
            [
              label,
              {
                avg: rounded(total / count, 1),
                min: rounded(low, 1),
                max: rounded(high, 1),
              },
            ],
          ]
        : [];
    }),
  );
}

function movementStats(streams: Streams, first: number, last: number) {
  const time = data(streams, "time");
  const moving = data(streams, "moving");
  const altitude = data(streams, "altitude");
  let movingSeconds = 0,
    measuredSeconds = 0,
    ascent = 0,
    descent = 0,
    measuredAltitude = false;
  for (let index = first + 1; index <= last; index++) {
    const t0 = number(time[index - 1]),
      t1 = number(time[index]);
    if (t0 !== null && t1 !== null && typeof moving[index] === "boolean") {
      const seconds = Math.max(0, t1 - t0);
      measuredSeconds += seconds;
      if (moving[index]) movingSeconds += seconds;
    }
    const a0 = number(altitude[index - 1]),
      a1 = number(altitude[index]);
    if (a0 !== null && a1 !== null) {
      measuredAltitude = true;
      ascent += Math.max(0, a1 - a0);
      descent += Math.max(0, a0 - a1);
    }
  }
  return {
    movingSeconds: measuredSeconds ? rounded(movingSeconds) : null,
    ascentFromSamplesMetres: measuredAltitude ? rounded(ascent) : null,
    descentFromSamplesMetres: measuredAltitude ? rounded(descent) : null,
  };
}

function projectedSplits(streams: Streams, plan: AssessmentPlan | null) {
  if (!plan?.blocks.length) return [];

  const time = data(streams, "time");
  const distance = data(streams, "distance");
  if (time.length < 2 || time.length !== distance.length) return [];

  const coordinates: Record<"seconds" | "metres", unknown[]> = {
    seconds: time,
    metres: distance,
  };
  let start = 0;
  const matches = [];
  for (const step of expandPlan(plan.blocks)) {
    if (start >= time.length - 1) break;
    const axis = coordinates[step.measure];
    const initial = number(axis[start]);
    if (initial === null) break;

    let end = start + 1;
    while (
      end < axis.length - 1 &&
      (number(axis[end]) ?? initial) < initial + step.amount
    )
      end++;

    const startDistance = number(distance[start]),
      endDistance = number(distance[end]);
    const startTime = number(time[start]),
      endTime = number(time[end]);
    if (
      startDistance === null ||
      endDistance === null ||
      startTime === null ||
      endTime === null
    )
      break;
    const recordedMetres = rounded(endDistance - startDistance);
    const elapsedSeconds = rounded(endTime - startTime);
    if (recordedMetres < 0 || elapsedSeconds <= 0) break;
    const completed = (number(axis[end]) ?? initial) >= initial + step.amount;
    const movement = movementStats(streams, start, end);
    const elapsedPace = pace(recordedMetres, elapsedSeconds);
    const movingPace = pace(recordedMetres, movement.movingSeconds);
    const comparisonPace = movingPace ?? elapsedPace;
    const targetPaceStatus =
      !completed || !step.pace || comparisonPace === null
        ? null
        : comparisonPace < step.pace[0]
          ? "faster"
          : comparisonPace > step.pace[1]
            ? "slower"
            : "within";
    matches.push({
      target: step,
      completed,
      recordedMetres,
      elapsedSeconds,
      ...movement,
      elapsedPaceSecondsPerKm: elapsedPace,
      movingPaceSecondsPerKm: movingPace,
      targetPaceStatus,
      samples: sampleStats(streams, start, end, time.length),
    });
    start = end;
  }
  return matches;
}

function zoneDistribution(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return (raw as Zone[]).flatMap((zone) => {
    if (
      (zone.type !== "heartrate" && zone.type !== "power") ||
      !Array.isArray(zone.distribution_buckets)
    )
      return [];
    const buckets = zone.distribution_buckets.slice(0, 15).flatMap((bucket) => {
      const min = number(bucket?.min),
        max = number(bucket?.max),
        seconds = number(bucket?.time);
      return min === null || max === null || seconds === null
        ? []
        : [{ min, max, seconds }];
    });
    return buckets.length ? [{ metric: zone.type, buckets }] : [];
  });
}

export function buildWorkoutEvidence(
  run: StravaRun,
  splits: StravaSplit[],
  telemetry: StravaTelemetry,
  plan: AssessmentPlan | null,
) {
  const streams = readStreams(telemetry.streams);
  const alignment = projectedSplits(streams, plan);
  return {
    activity: {
      distanceMetres: number(run.distanceMeters),
      movingSeconds: number(run.movingSeconds),
      movingPaceSecondsPerKm: pace(run.distanceMeters, run.movingSeconds),
      averageHeartRateBpm: number(run.averageHeartRate),
      elevationGainMetres: number(run.ascentMetres),
      devicePower:
        typeof telemetry.detail.device_watts === "boolean"
          ? telemetry.detail.device_watts
          : null,
      ...metrics(telemetry.detail, generalFields),
    },
    plan,
    streamMeasurements: sampleStats(streams, 0, Infinity),
    streamMovement: movementStats(streams, 0, data(streams, "time").length - 1),
    zones: zoneDistribution(telemetry.zones),
    metricSplitCount: splits.length,
    metricSplits: capped(splits, 40).map((split) => ({
      number: split.number,
      distanceMetres: number(split.distanceMetres),
      movingSeconds: number(split.movingSeconds),
      paceSecondsPerKm: pace(split.distanceMetres, split.movingSeconds),
      averageHeartRateBpm: number(split.averageHeartRate),
      elevationChangeMetres: number(split.elevationChange),
    })),
    recordedLapCount: telemetry.laps.length,
    recordedLaps: capped(telemetry.laps, 40).map((lap, index) => {
      const start = number(lap.start_index),
        end = number(lap.end_index);
      const count = data(streams, "time").length;
      const hasBounds =
        start !== null &&
        end !== null &&
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 0 &&
        end > start &&
        end < count;
      return {
        number:
          number(lap.lap_index) ??
          (telemetry.laps.length <= 40 ? index + 1 : null),
        distanceMetres: number(lap.distance),
        movingSeconds: number(lap.moving_time),
        paceSecondsPerKm: pace(lap.distance, lap.moving_time),
        ...metrics(lap, lapFields),
        samples: hasBounds ? sampleStats(streams, start, end, count) : {},
      };
    }),
    approximatePlanSplitCount: alignment.length,
    approximatePlanSplits: capped(alignment, 80),
  };
}
