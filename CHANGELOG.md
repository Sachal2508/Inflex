# Inflex changelog

## 4.0.0

A ground-up redesign plus features ported from FlexPro.

### Design
- Swiss design system in light and dark: white sheet (charcoal at night), one Klein-blue accent, 1px hairline rules, square corners, no glass, blur, gradients or purple.
- One typeface, Archivo (OFL), with narrow figures for scores, GPAs, percentages and dates.
- New logo: a blue square with a stylised "f" (an inflection curve with a crossbar).
- Sign-in page rebuilt against the real Flex markup: form on the left, a blue panel with today's date and the portal's welcome line on the right; the Cloudflare check follows the Inflex theme.
- Sidebar: numbered sections with item counts that fold open and shut like a stack (remembered between visits), drawn hover rule, staggered submenus.
- Motion: per-page entrances (marks columns drop in, the score card unmasks, transcript semesters unfold and the chart draws itself, attendance rows cascade), numbers count up, meters grow, page-to-page view transitions, and a circular reveal when switching theme. All of it respects "reduce motion".
- Rebuilt pages: Home, Marks, Attendance, Transcript, Study Tools, GPA Planner, toasts, tour, command palette, toolbar popup, welcome and goodbye pages.
- Custom release pop-up with a signature, editable in one config object.

### Fun
- New attendance lines (warnings, perfect record and a note on every lecture), rewritten to tease the situation, never the student.
- One-liners on Marks (per course and per assessment) and Transcript (CGPA and each semester).

### Export & share
- Timetable, exam schedule and free rooms export as an image, a calendar file (.ics: 16 weekly repeats for classes, one event per exam), CSV or plain text, and share through the system share sheet (or copy the image to paste into WhatsApp/Discord).
- Free rooms: a whole-day view listing the empty rooms in every slot, plus rooms that are empty all day.

### Features
- Home dashboard built on real data: CGPA, standings, attendance, off-hours, today's classes, deadlines and exams.
- Attendance: per-lecture notes (unique within a course and stable between visits), attendance % against the 80% line, off-hour blocks, a course overview strip.
- Marks: grade and progress on every course tab, grade stamp, cut-off ruler, plain-language target sentence.
- Relative grading on the mean class average (port of FlexPro, verified with the app's 81 test cases).
- Official FAST timetable workbook: room × period grid with exact class lengths from merged cells, course-list enrichment (codes and titles), section matching, and free rooms across every class.
- Exam date sheets: import the official mids/finals sheet and see only your papers.
- Transcript record summary with SGPA/CGPA trend chart.
- GPA Planner: an inline credit-hour picker instead of excluding courses.
- Popup: theme and Inflex on/off switches that update open Flex tabs live.

### Fixes
- Marks: course names were read out of other tables' cells on some layouts, which created fake "Session" courses.
- Marks: names like "CS2009 - Design…" kept a leading dash.
- Transcript: semester names fell back to "Semester N" when no space followed the year.
- Sidebar organizer pulled submenu items out of their parents.
- Home quick links pointed at routes that don't exist; links now come from your sidebar.
- Command palette: Marks and Attendance used the wrong routes.
- Home dashboard was injected inside the "University Information" card and showed placeholder events.
- Sign-in and email alerts no longer use a third-party OAuth client or server; both come from `src/shared/config.js`.
