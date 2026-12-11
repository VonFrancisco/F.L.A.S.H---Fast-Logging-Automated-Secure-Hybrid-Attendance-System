# I.R.I.S. setup

I.R.I.S. uses the existing F.L.A.S.H. Supabase project and Director login. The shared backend calls Gemini 3.6 Flash through the Gemini REST API using built-in `fetch`.

## Run with VS Code Live Server

Use Node.js 22 or newer. Run the terminal commands from the repository root, which contains both `CyberByte-Prototype` and `supabase`.

1. In VS Code, open `supabase/functions/.env` and replace `YOUR_API_KEY_HERE` on the `GEMINI_API_KEY` line. If the file is absent, run `Copy-Item supabase/functions/.env.example supabase/functions/.env` first.
2. If the I.R.I.S. migration has yet to be applied, run `supabase/migrations/20261209000100_iris_attendance.sql` in the existing project's Supabase SQL Editor. Local previews use the same hosted authentication and attendance database as production.
3. Start the local backend in one terminal and keep it open.

   ```powershell
   node supabase/functions/iris/local.mjs
   ```

4. Open `CyberByte-Prototype` itself as the VS Code folder and start Live Server from `index.html`. This keeps the backend secret file outside the served folder. Alternatively, run these commands in a second terminal.

   ```powershell
   npm.cmd ci --prefix CyberByte-Prototype/project-files
   npx.cmd --yes http-server CyberByte-Prototype -p 8080
   ```

Open the frontend at its `localhost` or `127.0.0.1` address and sign in as a Director on that same origin. The frontend sends I.R.I.S. requests to `http://127.0.0.1:8787/functions/v1/iris`. The local listener accepts cross-origin requests from loopback pages and verifies each Director session through hosted Supabase. Live Server serves the frontend files only.

Check the listener and test Gemini independently from a second terminal.

```powershell
Invoke-RestMethod http://127.0.0.1:8787/health
node supabase/functions/iris/local.mjs --check-gemini
git check-ignore supabase/functions/.env
```

The Gemini check sends a one-word prompt and reports the model, HTTP status, and whether text was generated. The backend logs categories for credential, quota, model, network, and migration failures. Use the request ID to match a panel error to its backend log entry.

## Deploy for production

After applying the migration to the hosted database, upload the secret and deploy the Edge Function. Production frontend origins call the hosted function through the existing Supabase client. Publish only `CyberByte-Prototype` to the web host.

```powershell
npx.cmd --yes supabase login
npx.cmd --yes supabase link --project-ref uofyngkautjumefhqtds
npx.cmd --yes supabase secrets set --env-file supabase/functions/.env
npx.cmd --yes supabase functions deploy iris --use-api
```

## Test the Director Dashboard

- Open **I.R.I.S.** and use **Generate Insights** on a date with completed attendance records. Check the executive summary, the Philippine-time timestamp, and the **Verified attendance figures**.
- Select **Regenerate Insights** after at least five seconds. Ask **“Which sections have recurring absences?”** and **“How has monthly tardiness changed?”**. The answer shows the attendance topic recognized by the backend. Choose an earlier **Reporting through** date to analyze an earlier window.
- Try a date with too few recorded students. I.R.I.S. should show an insufficient-data message. With no provider key configured or a provider outage, the panel shows the verified figures whenever they are available.
- A non-Director session should receive an authorization error from the function, even if it calls the endpoint directly.
- Run the automated handler tests with `node --test supabase/tests/iris.test.mjs`.

## Definitions and privacy

The database uses the latest recorded status per student and completed session, grouped by the session start date in Philippine time. Present and Late both count toward attendance, and the denominator for each rate is the number of recorded Present, Late, and Absent marks. The reporting window covers the selected calendar month through the reporting date plus the previous five months. The daily detail covers the last fourteen calendar days and weekly detail the last twelve Monday-starting weeks within that window. The final week or month may be partial.

Periods and groups require at least ten distinct students. A review flag uses a ten-percent absence or tardiness rate, and a recurring flag requires two qualifying weeks with the same issue. The statistics look for section metadata on the student or course record. Records without section metadata can be flagged at the course level. The panel lists up to twenty flagged groups.

The Edge Function sends aggregate rates, reporting dates, and aliases such as **Group A** to Gemini. Actual section and course labels are shown only in the Director panel. Ask I.R.I.S. maps typed questions to supported attendance topics inside the Edge Function. The provider receives the topic and aggregate data. The database limits each Director to one request every five seconds and twenty per hour. Generated text is cached in the function instance for up to ten minutes when the aggregate inputs are unchanged. Regenerate bypasses that cache.
