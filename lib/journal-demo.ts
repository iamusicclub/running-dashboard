import { shiftDay, type TrainingWeek, type Workout } from "./journal";

export const demoToday = "2026-12-24";
const monday = "2026-12-21";
const sunday = "2026-12-27";
export const demoWeek: TrainingWeek = {
  id: sunday,
  weekStartingDate: monday,
  weekEndingDate: sunday,
  sessions: [
    {
      day: "Monday",
      index: 0,
      title: "Easy run",
      type: "easy",
      km: 8,
      pace: "5:10–5:30",
    },
    {
      day: "Wednesday",
      index: 2,
      title: "Threshold",
      type: "threshold",
      km: 10,
      pace: "4:08–4:16",
    },
    {
      day: "Friday",
      index: 4,
      title: "Recovery",
      type: "recovery",
      km: 6,
      pace: "5:25–5:50",
    },
    {
      day: "Sunday",
      index: 6,
      title: "Long run",
      type: "long-run",
      km: 14,
      pace: "4:55–5:20",
    },
  ].map((item) => ({
    id: `sample-${item.index}`,
    sourceRowNumber: 1,
    weekEndingDate: sunday,
    plannedDate: shiftDay(monday, item.index),
    dayName: item.day,
    dayIndex: item.index,
    rawText: item.title,
    title: item.title,
    sessionType: item.type,
    isRestDay: false,
    isKeySession: item.type === "threshold" || item.type === "long-run",
    distance: {
      minimumKm: item.km,
      maximumKm: item.km,
      display: `${item.km} km`,
    },
    targetPaceText: item.pace,
  })),
};

export const demoWorkouts: Workout[] = Array.from(
  { length: 26 },
  (_, index) => {
    const day = shiftDay("2026-12-23", 7 * (index - 25));
    const weekPace = 280 + Math.max(0, 22 - index) + (index % 4 === 0 ? 4 : 0);
    const threshold: Workout = {
      id: `${day}T08:00:00.000Z`,
      date: day,
      name: "Threshold intervals",
      type: "threshold",
      laps: (index === 25
        ? [315, 300, 255, 250, 298, 251, 249, 292, 255, 317]
        : [
            weekPace + 32,
            weekPace - 24,
            weekPace - 25,
            weekPace + 28,
            weekPace - 27,
            weekPace + 14,
          ]
      ).map((seconds, lap) => ({
        metres: 1000,
        seconds,
        heart: [130, 145, 156, 162, 149, 161, 165, 151, 164, 136][lap],
        elevation: [5, 7, 3, 2, 5, 4, 1, 6, 4, 2][lap],
      })),
    };
    const easyDate = shiftDay(day, -2);
    const easy: Workout = {
      id: `${easyDate}T08:00:00.000Z`,
      date: easyDate,
      name: "Easy aerobic run",
      type: "easy",
      laps: [328, 323, 322, 319, 315, 310, 313, 319].map((seconds, lap) => ({
        metres: 1000,
        seconds: seconds + Math.round((25 - index) / 2),
        heart: 135 + (lap % 6),
        elevation: lap - 2,
      })),
    };
    const longDate = shiftDay(day, -3);
    const long: Workout = {
      id: `${longDate}T08:00:00.000Z`,
      date: longDate,
      name: "Steady long run",
      type: "long-run",
      laps: Array.from({ length: index % 3 === 0 ? 12 : 14 }, (_, lap) => ({
        metres: 1000,
        seconds: 316 - lap,
        heart: 130 + lap,
        elevation: (lap % 5) - 2,
      })),
    };
    return [threshold, easy, long];
  },
)
  .flat()
  .sort((a, b) => b.id.localeCompare(a.id));
