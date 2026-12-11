# FLASH browser-only QR demo

The professor and student pages share a temporary attendance session through browser `localStorage`. Open both pages in separate tabs in the same browser. The professor tab shows check-ins and campus-location results; no server or backend is included.

## Open the demo

1. If `project-files/node_modules` is missing, install Node.js 18 or newer and run `npm.cmd install --prefix project-files` from the project root. This installs the QR generator and decoder; it does not start a server.
2. Open `index.html` in a browser and sign in as a professor. Use a second tab to open the same `index.html` and sign in as a student.
3. In the professor tab, start a session. In the student tab, open **Scan QR / ID**. **Mobile App** requires the professor's current QR (scanned or uploaded) and validates it before checking location. **Webcam (ID)** sends the student's geofence status directly to the active professor session without scanning a QR. Both paths add or update the student's live-roster row with a check-in time.
4. The professor's live roster updates from browser storage. **Verify Campus Location** and check-in times are shown only in that roster.

## Limitations

- The roster syncs only between tabs in the same browser profile. It does not sync to another device or another browser.
- Location requires browser permission. Up to 40 m is **Onsite**, over 40 m through 1,000 m is **Near campus (Online)**, and farther away is **Online**; unavailable location is labeled **Location unavailable**. Only the category is saved and shown in the professor's roster, not the measured distance or accuracy.
- The QR and browser-stored session are demo-only and can be altered. Webcam (ID) intentionally does not validate a QR. This is not secure attendance or production authentication.
- Session data is temporary and can be cleared by ending the session or clearing browser storage.

## Project layout

- Project root — login and role dashboard HTML files
- `css/` — shared stylesheets
- `js/` — shared authentication, timeout, attendance, and I.R.I.S. frontend scripts
- `pic/` — image assets
- `supabase/` — database migrations, tests, and the complete I.R.I.S. backend
- Dashboard styles remain inline in their HTML files; the old standalone stylesheet was unused.
