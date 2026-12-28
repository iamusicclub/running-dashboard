# Run Journal

A one-page Next.js dashboard for a personal training plan, recent Strava activity and workout analysis.

## Run locally

Use Node.js 22 or later. Install the dependencies with `npm install`, then run `npm run dev`. Open `/?demo=1` for a sample plan and synthetic workouts. Sample mode makes no integration requests and does not write to the browser's saved plan or workout data.

## Data sources

- **Google Sheets.** The existing CSV reader and default sheet tab supply the weekly plan. Edits to session type, planned distance and target pace are browser-local overrides. The sheet remains the source for unedited sessions. The plan's completion status uses matching workouts imported into this browser.
- **Strava.** Retain the deployment's `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` and `STRAVA_REDIRECT_URI`. The redirect URI points to `/api/strava/callback` on the dashboard origin. Connect once from the new page to create an authenticated, encrypted browser session. The dashboard checks the latest activities when open and approximately every 30 minutes while visible. Activity and split data are fetched on demand and displayed to the authenticated browser. The previous global Firestore token and activity cache are not used by the new app. The branch does not migrate or delete existing Firestore data.
- **Imported workouts.** Export running activities as TCX directly from a watch or Garmin Connect. Import one or more files in the Imported workouts view. Imports are saved locally, deduplicated by activity start time and can be tagged by session type. Pace, heart rate and elevation are shown where recorded. Pace uses recorded TCX lap time and distance. The six-week and six-month progress views compare weekly distance, quality-session pace or easy-session pace at 135–145 bpm. Empty weeks remain visible as gaps.
- **Assessments.** Run and progress assessments use in-browser rules and evidence from the imported workouts and plan. They make no model requests. Strava API data is only used in the authenticated activity view. See the [Strava API Policy](https://www.strava.com/legal/api_policy) for its AI, analytics and retention restrictions.

## Verify a release

Run `npm run build` and review sample mode. On an authorised deployment, check the weekly sheet, connect Strava, select a run, verify the pace and heart-rate charts, then disconnect. Use Strava's Connected Apps settings to revoke app access across browser sessions. Import a direct TCX export and verify the run assessment, editable plan and both progress windows.
