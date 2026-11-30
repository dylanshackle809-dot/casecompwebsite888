# Vantage: product brief

This brief covers what the site is for and what it has to do. It doesn't say how it should look. Apart from the colours below, the visual design, layout and code structure are your call.

## What it is

Vantage is the day-of web app for a one-day student case competition. It's called Vantage and is run by UBC Sauder. On the day, about 20 teams of 4 from 8 schools work on one business case, then present it to judges in several rooms. The app replaces the clipboards, spreadsheets and group chats organizers usually juggle.

It has two parts:

1. **A public event page.** This is the front door: what the event is, when and where it happens, the schedule, the format, the awards, and a way into the app.
2. **The event app.** People use it during the day, and what they see depends on their role: organizer, judge, team or public.

The current version is a single-file prototype (`index.html`). It runs on sample data and a simulated clock, and keeps its state in the browser's sessionStorage. There's no backend. Keep it as one file with no build step unless there's a good reason to change that.

## The event (sample data)

| | |
|---|---|
| Date | Saturday, March 14, 2026 |
| Venue | UBC Sauder School of Business, Vancouver |
| Case | "Rethinking the corner store: neighbourhood food access in East Vancouver" |
| Teams | 20 teams of 4, from 8 schools |
| Rooms | A–E (5 rooms), 3 judges per room |
| Rounds | 2 preliminary rounds. Every team presents once per round, in a **different room** each time (so to a different panel). |
| Slot | 15 min each: 7 min pitch, 3 min Q&A, then changeover |
| Case release | 4 staggered waves, 15 min apart (11:15, 11:30, 11:45, 12:00), so every team gets the same prep time |
| Deliverables | Solution paper (due 11:00), slides (due 16:00, **required to be a finalist**), sponsor video (due 16:30) |
| Finals | The top 3 present again live at the closing ceremony to a 5-judge panel, scored out of 50 |
| Awards | 1st, 2nd and 3rd place, Top Deliverable, Top Sponsor Video, Best Speaker |

**Schedule:**
- 9:00 Opening
- 9:15 Keynotes
- 10:15 Deliverable work
- 11:15 Staggered case release
- 12:00 Lunch + Community Expo
- 13:15–16:00 Round 1 & 2 presentations
- 16:30 Sponsor video due
- 17:00 Closing ceremony and finals

All event settings live in one `CONFIG` object and all sample people live in one `SEED` object. The event should be reconfigurable just by editing those.

## Roles and what each one needs

A **"View as"** switcher in the app lets anyone switch between the four roles. This stands in for real sign-in. Each role gets its own navigation.

### Organizer: runs the day
- **Overview.** What's happening now and what's next, with a live countdown. Then a prioritised "needs you" list with a one-click action on each item:
  - absent judges
  - missing deliverables
  - overdue scores
  - teams not fully checked in
  - open integrity reports

  It also shows headline numbers (checked in, judges present, papers in, scores in), recent announcements and the rest of the day.
- **Check-in.** Check people in or undo it with one tap, per person, or a whole team at once. Has search by team, school or person, and filters for all, not fully checked in, and complete. Teams with people still missing are listed first, and there's a running "N to arrive" count. A second tab checks in judges. Can export a CSV.
- **Schedule.** A timeline of the day with the current item highlighted and a progress bar. There's also a room grid (rooms × time slots for both rounds). In it, organizers can **swap** two teams' slots. The swap must stop a team from presenting in the same room in both rounds.
- **Teams.** A sortable, searchable table with these columns:
  - team and school
  - case-release wave
  - Round 1 and Round 2 room and time
  - files (e.g. "2 of 3", naming anything missing or late)
  - check-in count

  Clicking a row opens a details drawer with members, schedule, deliverables, scoring progress and preliminary rank. Organizers can add, edit and delete teams. A new team goes into the first free slots in both rounds.
- **Results.** A live preliminary ranking. It must explain how ranking works, but keep the explanation out of the way.
  - Ranking uses **per-judge normalisation**. Each judge's totals become z-scores against that judge's own average, then they're averaged per team, so a harsh judge and a generous one count equally.
  - Ties break on the raw Feasibility & budget score.
  - The top 3 are highlighted.
  - Other features: a "hide names" mode that's safe for a projector, CSV export, a list of judges with overdue scores (with a Remind action), and award tallies (Top Deliverable votes and Best Speaker nominations from judges). There's also a picker for the sponsor's Top Sponsor Video choice.
- **Finals.**
  1. Pick the finalists. The top 3 are suggested, and only teams that submitted slides are eligible.
  2. Enter each finals judge's score out of 50.
  3. See the live final ranking.
- **Reveal view.** A full-screen projector mode for the closing ceremony. It steps through the awards and then the podium using the keyboard (arrows or space, Escape to exit).
- **Announcements.** Post a message (200 characters max) as **Info** or **Urgent**. It appears as a banner for every role until each person dismisses it. Urgent banners must be much more prominent than info ones.
- **Integrity inbox.** Reports submitted by anyone. Each can be marked resolved.

### Judge: scores their room
- **My queue.** The judge's room and round, who they're judging with, and the teams in slot order. Each team shows its status: upcoming, presenting now, draft, submitted, or not scored (overdue). A team can't be scored before its slot starts.
- **Scoresheet.**
  - A pitch/Q&A **timer** with start/pause/reset and warnings near the end and when time is over.
  - Five criteria, each scored 1–10:
    - problem analysis & use of data
    - feasibility & budget (this is the tiebreaker)
    - implementation plan
    - community impact
    - presentation & Q&A
  - Optional comments, a Best Speaker nomination (choose one team member), and a Top Deliverable vote.
  - Drafts autosave. **Submit locks** the score, and a locked score can be reviewed but not changed.
- A warning if the judge hasn't checked in.

### Team: knows where to be
- **My team.**
  - What's next for this team, with a countdown: case release, their slot, deadlines.
  - Both presentations, with room, building location and time.
  - Each deliverable, with its due time and status (not yet / submitted / late / missing) and an upload button. Late uploads are allowed but marked late.
  - Who on the team has checked in.

### Public
- Schedule, announcements, and Report an issue.

### Everyone
- **Report an issue.** A confidential integrity report form (which team it's about, a description, optional contact). Only organizers see these reports.
- **The simulated clock.** It's in the top bar and can be paused, scrubbed, or jumped to preset times. Countdowns, "now" highlights, statuses (late, overdue, presenting now) and banners all follow it.

## Public event page

This is the first thing people see, and it should also be reachable from inside the app. It should include:
- **A hero:** event name, case title, when, where and who.
- **"Today" line:** while the event is running, a one-line "Now: … · until …" strip.
- **The day at a glance:** the schedule.
- **How it works:** the format in 4 steps.
- **Awards.**
- **"I'm a…" entry points:** Team, Judge and Organizer, each opening the app in that role.

The main "Open the event app" button opens the **Public** view.

## Must-haves

- Accessibility to WCAG 2.2 AA:
  - real buttons and links
  - visible focus
  - keyboard support everywhere, including menus, dialogs and the reveal view
  - touch targets of at least 44px
  - status always shown in words, not by colour alone
  - live regions for countdowns and toasts where it makes sense
  - support for reduced motion
- Works well on a phone: use a bottom tab bar on small screens and a sidebar on desktop.
- Short, direct copy. Labels and facts, not explanatory paragraphs.
- Light mode only.
- Loading, empty and error states for the main lists. There's a "simulate connection error" toggle in a demo menu.
- Every person in the sample data is fictional.

## Colour palette

These are the only fixed visual rules. Orange is the brand colour and also means "now". Crimson is reserved for problems.

| Role | Colour |
|---|---|
| Brand / primary action / links | `#C2410C` (burnt orange) |
| Hover / pressed, accent text | `#9A3412` |
| Soft accent background (highlighted rows, selected) | `#FFEBDC` |
| "Now" highlight | `#FF8A3D`, gradient to `#F5731F`; text on it `#1C1410` |
| Top bar gradient | `#C2410C` → `#A8380A` |
| Page background | `#FBF7F3` |
| Surface | `#FFFFFF`, raised `#F6EFE8` |
| Borders | `#E6DDD5`, strong `#8F7E71` |
| Text | `#1C1410` / secondary `#4D4038` / tertiary `#6B5D52` |
| Problem (missing, overdue, late, absent) | `#9F1239` (crimson), soft `#FCE7EC` |
| Success | `#1D6B43` |
| Dark surfaces (judge timer, reveal view) | `#1C1410` |

White text on `#C2410C` passes AA (5.2:1). Keep every text/background pair at AA or better.
