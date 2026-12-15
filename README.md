# Inflex

FAST-NUCES Flex portal, redesigned. Inflex adds the things Flex never had: a grade for every course, a target-grade sentence, attendance that tells you exactly how many off-hours are left, a GPA planner, the official FAST timetable and exam date sheets, and a Home page about you.

**Unofficial. Not affiliated with or endorsed by FAST-NUCES.**

## What's inside (v4.0)

- **Design: "ink & highlighter"**: warm paper in light mode, charcoal in dark mode, ink-black actions and a highlighter-yellow mark for whatever is selected or important. No glass, no blur, no gradients.
- **Home**: CGPA, average standing, attendance and off-hours at a glance; every course this semester with grade and attendance side by side; today's classes; upcoming deadlines and exams; quick links resolved from your real sidebar.
- **Marks**: each course tab shows its grade and progress. The overall card has a grade stamp, a ruler with every grade cut-off, the class average, an "Aim for" sentence (what you need on the work still to come), and a **relative grading** line (what you would get on the class mean, using the same rules as FlexPro). Categories read like ledgers, and anything below the class average gets a red-pen mark.
- **Attendance**: course chips across the top, attendance % against the 80% line, one block per allowed off-hour, and a **Note column with its own line for every lecture**. Notes respond to context: first class, comebacks, streaks, back-to-back offs, and the exact lecture that crossed the warning line or the limit.
- **Transcript**: CGPA summary with an SGPA/CGPA trend chart, semester tabs with SGPA, ledger-style course rows with grade badges, a GPA predictor, and PDF export.
- **Study Tools** (`Alt + T`): deadlines, grade planner, timetable, free rooms and **exams**. Import the *official* FAST timetable workbook: Inflex reads the room × period grid with exact class times, matches your sections (multi-section cells like `BCS-3A/5A` included), and finds free rooms across every class. Drop in the exam date sheet to see only your papers.
- **GPA Planner**: if credit hours haven't loaded yet, pick them inline instead of hitting a dead end.
- **Command palette** (`Ctrl/Cmd + K`), a toolbar popup with theme and on/off switches, a welcome page on install, and a goodbye page on uninstall.

## Get Inflex

Pick one:

- **Download ZIP** (no tools needed): on the [repo page](https://github.com/Sachal2508/Inflex), click the green **Code** button → **Download ZIP**, then unzip it somewhere permanent (not your Downloads folder, since Chrome loads it from there every time).
- **Clone with git** (easy to update later with `git pull`):

  ```bash
  git clone https://github.com/Sachal2508/Inflex.git
  ```

## Install (load unpacked)

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`) and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select the `Inflex` folder (the one that contains `manifest.json`).
3. Pin Inflex from the puzzle-piece menu so the toolbar popup is one click away.
4. Open [flexstudent.nu.edu.pk](https://flexstudent.nu.edu.pk/) and sign in. Visit Transcript, Marks and Attendance once so Home has real numbers.

### Updating

- Cloned: run `git pull` inside the folder, then click the reload ↻ icon on Inflex in `chrome://extensions`.
- ZIP: download the new ZIP, replace the old folder's contents, then click reload ↻.

## Your settings (`src/shared/config.js`)

| Key | What it does |
| --- | --- |
| `OAUTH_CLIENT_ID` | Your Google OAuth "Web application" client ID. Needed only for email grade alerts. |
| `NOTIFIER_URL` | Your deployed `cloudflare-worker` URL. Needed only for email grade alerts. |
| `UNINSTALL_URL` | Page opened after someone removes Inflex (defaults to your GitHub Pages goodbye page). |
| `FEEDBACK_URL` | Where "Send feedback" links go. |

If the first two are empty, the popup shows "Email alerts are not set up" and nothing is ever sent anywhere. Everything else works without them.

### Turning on email alerts

1. Load the extension once and copy its ID from `chrome://extensions`.
2. In Google Cloud Console, create an OAuth client of type **Web application** with redirect URI `https://<extension-id>.chromiumapp.org/` and scope `userinfo.email`. The consent screen's app name is what users see when signing in.
3. Deploy the worker in `cloudflare-worker/` with `wrangler deploy`, after setting its secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `EXTENSION_ID`, `SENDER_EMAIL`, `BREVO_API_KEY` (see `wrangler.toml`).
4. Put the client ID and worker URL into `src/shared/config.js` and reload the extension.

To keep the same extension ID across machines (so the OAuth redirect keeps working), add your own `"key"` to `manifest.json`. Chrome shows it after you pack the extension once.

### Hosting the goodbye page

`docs/goodbye.html` is a standalone page. In your GitHub repo go to **Settings → Pages**, choose branch `main` and folder `/docs`. It will then be served at `https://<user>.github.io/Inflex/goodbye.html`, which is the default `UNINSTALL_URL`.

## Editing the release pop-up

The "Inflex 4.0 is here" card is `FF_UPDATE_CONFIG` near the top of `src/content/content.js`. Change the title, intro, highlights and signature, and bump `storageKey` (for example to `ff_update_v410_note_dismissed`) so everyone sees the new note once.

## Develop

```bash
npm test            # 56 tests: parsers, CGPA, attendance notes, FlexPro equivalence, build checks
npm run pack        # Chrome Web Store zip from an explicit allowlist
npm run generate-icons   # PNG icons from assets/icons/*.svg (needs sharp)
```

Project map:

```
src/content/   design-tokens.css · typography.css · theme-shell.css · theme-marks.css
               theme-transcript.css · theme-overlays.css · attendance-enhanced.css · home-dashboard.css
               content.js (marks, transcript, planner, release note) · ff-attendance.js · home-dashboard.js
               ff-relative.js · ff-fast-timetable.js · study-tools.js · command-palette.js
src/popup/     toolbar popup
src/pages/     welcome page (opens on install)
src/shared/    config.js
docs/          goodbye page for GitHub Pages
assets/        logo, icons, fonts (Archivo, SIL OFL)
```

## Privacy

See [PRIVACY.md](PRIVACY.md). In short: Inflex reads the Flex portal in your browser, keeps summaries in extension storage, never reads or stores your Flex password, and has no analytics.

## Contributing

Inflex is open source and contributions are welcome.

1. Fork the repo and create a branch (`git checkout -b my-fix`).
2. Make your change, reload the extension, and check it on the Flex portal.
3. Run `npm test` and make sure everything passes.
4. Open a pull request describing what changed and why.

Found a bug or have an idea? [Open an issue](https://github.com/Sachal2508/Inflex/issues/new).

## License

MIT, © Muhammad Sachal. Font: Archivo under the SIL Open Font License (see `assets/fonts`).
