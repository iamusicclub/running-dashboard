# Scott Coulter’s Run Journal

A one-page Next.js dashboard for a personal training plan, recent Strava activity and workout analysis.

## Run locally

Use Node.js 22 or later. Install the dependencies with `npm install`, then run `npm run dev`.

## Data sources

- **Google Sheets.** The existing CSV reader supplies the weekly plan. Edits to the session description, type, planned distance, target pace and split blocks are saved in the current browser. The plan matches sessions to Strava runs.
- **Strava.** Set `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` and `STRAVA_REDIRECT_URI` on the deployment. The redirect URI points to `/api/strava/callback` on the dashboard origin. The dashboard loads approximately six months of activities for the connected athlete and refreshes while open. The charts compare distance, quality-session pace or easy-session pace at 135–145 bpm. Pace comparisons use runs matched to the relevant session types in the weekly plan.

## Planned splits

Select a session in the weekly planner and expand its **planned splits**. Add blocks in running order. For example, use a 2 km warm-up, a work block of 5 repeats of 1,000 m at 4:05–4:15/km with 90 seconds between repeats, and a 2 km cool-down. Set a block by metres or enter a duration such as `15:00`, `15 min` or `75s`. A recovery after the last repeat is optional. In the Strava activity view the run date selects the default session, with a selector for a different session from that week.

## Sync run notes across devices

In the Vercel project's **Storage** tab, create a **private Blob** store and connect it to **Production** with OIDC enabled. Vercel provides the store ID to the project. Redeploy the journal after connecting it. For local testing, use a separate private store and pull its development settings with the Vercel CLI.

Once storage is connected, use the same Strava account on each device. Open a run on the original browser to import its existing note. If a different note is already synced, the browser copy remains available under **Earlier note from this browser**. When storage has yet to be connected, new notes remain local. Clearing a synced note and saving clears it across devices.

## Strava AI assessments

Enable this integration only for an athlete and processing covered by written authorisation. Set these server-side environment variables on the hosting deployment.

- `STRAVA_AI_ATHLETE_ID` is the permitted numeric Strava athlete ID. The server compares it with the activity owner returned by Strava. The assessment panel shows the connected athlete ID if setup is incomplete.
- `OPENAI_API_KEY` is the server-side key for the approved OpenAI API project.

Set both values for Production in the hosting dashboard, then redeploy. An assessment runs when the authorised athlete views a run. It uses the planned workout, recorded laps and available metrics such as moving and elapsed pace, heart rate, power, cadence, grade, elevation, temperature, and Strava zones. Availability depends on the activity and its device. When aligned time and distance streams are available, projected plan segments are treated as approximate comparisons rather than recorded lap boundaries.

The request contains workout metrics, structured targets and any notes saved for that run in the journal. Run notes sync across devices when private storage is connected. Use **Save and assess** to generate a new assessment with the updated notes. The request omits Strava descriptions, GPS, absolute dates, names, account and activity IDs. The model response uses `store: false` and is held in the current dashboard tab. OpenAI's [API data controls](https://developers.openai.com/api/docs/guides/your-data) describe its separate retention settings. The dashboard continues to show the run if the assessment stalls or fails.

## Verify a release

Run `npm run build`. On an authorised deployment, check the weekly sheet, connect Strava, select a run, verify the pace and heart-rate charts, save a repeat and recovery block, verify that the assessment uses the selected plan and recorded metrics, then disconnect. Use Strava's Connected Apps settings to revoke app access across browser sessions. Verify the Strava-backed progress charts across both time windows.
