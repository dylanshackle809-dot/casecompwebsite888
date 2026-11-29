# Vantage

A clickable prototype for Vantage, a one-day student case competition at UBC Sauder. It covers check-in, the schedule, teams, judge scoring, results, finals, announcements and integrity reports.

It is one self-contained file: open `index.html` in a browser. There is no build step and no backend. All data is sample data, and every judge is fictional.

## Demo it

- Use the role switcher in the top bar (Organizer, Judge, Team, Public) to see each view.
- Click the clock to open the demo controls: move the simulated time, jump to key moments, simulate a connection error, or reset the sample data.
- On Results, use "Fill demo scores", then go to Finals and use "Reveal view" for the closing-ceremony screen.

## Reuse it for another event

Edit the `CONFIG` block at the top of the script for the event name, colours, rooms, rounds, rubric, deliverables and run of show. Edit `SEED` just below it for teams, judges, announcements and reports.

## What a production version needs

Search the file for `TODO (production):`. The main gaps are sign-in, a database, real-time sync between devices, file uploads to storage, and notifications. Changes are kept only for the current browser session.
