# Run Journal

A one-page Next.js dashboard for a personal training plan, recent Strava activity and workout analysis.

## Run locally

Use Node.js 22 or later. Install the dependencies with `npm install`, then run `npm run dev`. Open `/?demo=1` for a sample plan and synthetic workouts. Sample mode makes no integration requests and does not write to the browser's saved plan or workout data.

## Data sources

- **Google Sheets.** The existing CSV reader and default sheet tab supply the weekly plan. Edits to session type, planned distance, target pace and split blocks are browser-local overrides. The sheet remains the source for unedited sessions. The plan's completion status uses matching workouts imported into this browser.
- **Strava.** Retain the deployment's `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` and `STRAVA_REDIRECT_URI`. The redirect URI points to `/api/strava/callback` on the dashboard origin. Connect once from the new page to create an authenticated, encrypted browser session. The dashboard checks the latest activities when open and approximately every 30 minutes while visible. Activity and split data are fetched on demand and displayed to the authenticated browser. The previous global Firestore token and activity cache are not used by the new app. The branch does not migrate or delete existing Firestore data.
- **Imported workouts.** Export running activities as TCX directly from a watch or Garmin Connect. Import one or more files in the Imported workouts view. Imports are saved locally, deduplicated by activity start time and can be tagged by session type. Pace, heart rate and elevation are shown where recorded. Pace uses recorded TCX lap time and distance. The six-week and six-month progress views compare weekly distance, quality-session pace or easy-session pace at 135–145 bpm. Empty weeks remain visible as gaps.
- **Imported-workout assessments.** These use in-browser rules against direct TCX imports and the plan, including the existing progress views.

## Planned splits

Open **Edit plan** for a week and expand a day's **planned splits**. Add blocks in running order. For example, use a 2 km warm-up, a work block of 5 repeats of 1,000 m at 4:05–4:15/km with 90 seconds between repeats, and a 2 km cool-down. Set a block by metres or seconds. A recovery after the last repeat is optional. In the Strava activity view the run date selects the default session, with a selector for a different session from that week.

## Strava AI assessments

Enable this integration only for an athlete and processing covered by written authorisation. Set these server-side environment variables on the hosting deployment.

- `STRAVA_AI_ATHLETE_ID` is the permitted numeric Strava athlete ID. The server compares it with the activity owner returned by Strava.
- `OPENAI_API_KEY` is the server-side key for the approved OpenAI API project.

An assessment runs when the authorised athlete views a run. It uses the planned workout, recorded laps and available metrics such as moving and elapsed pace, heart rate, power, cadence, grade, elevation, temperature, and Strava zones. Availability depends on the activity and its device. When aligned time and distance streams are available, projected plan segments are treated as approximate comparisons rather than recorded lap boundaries.

The request contains workout metrics and structured targets. It excludes GPS, absolute dates, names, notes, account and activity IDs. The model response uses `store: false` and is held in the current dashboard tab. OpenAI's [API data controls](https://developers.openai.com/api/docs/guides/your-data) describe its separate retention settings. The dashboard continues to show the run if the assessment stalls or fails.

## Verify a release

Run `npm run build` and review sample mode. On an authorised deployment, check the weekly sheet, connect Strava, select a run, verify the pace and heart-rate charts, save a repeat and recovery block, verify that the assessment uses the selected plan and recorded metrics, then disconnect. Use Strava's Connected Apps settings to revoke app access across browser sessions. Import a direct TCX export and verify the run assessment, editable plan and both progress windows.
