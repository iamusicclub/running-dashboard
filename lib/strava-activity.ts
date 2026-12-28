export type StravaRun = {
  id: number;
  name: string;
  date: string;
  distanceMeters: number;
  movingSeconds: number;
  averageHeartRate: number | null;
  ascentMetres: number | null;
  workoutType: number | null;
};

export type StravaSplit = {
  number: number;
  distanceMetres: number;
  movingSeconds: number;
  averageHeartRate: number | null;
  elevationChange: number | null;
};

export type StravaAssessmentStatus =
  "ready" | "needs-setup" | "account-mismatch" | "owner-unavailable";
