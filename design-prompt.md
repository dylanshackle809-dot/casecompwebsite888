# Prompt for Claude Design: Vantage redesign

Copy everything below the line into Claude Design.

---

I need new mockups for **Vantage**, the day-of web app for a one-day student case competition at UBC Sauder (Saturday, March 14, 2026, about 20 teams of 4, 15 judges, 5 presentation rooms, two judged rounds, then a live final for the top 3). A working prototype exists. Its features and content are right. Its look is the problem: it reads as a generic AI-generated dashboard. Redesign the visual and information design so it is easier to read, more accessible, and looks like a team made deliberate choices.

## Who uses it, and where

There are four roles. Each one sees a different set of screens:

- **Organizer** (laptop at the ops desk, sometimes a phone while walking around): Overview, Check-in, Schedule, Teams, Results, Finals, Announcements, Integrity inbox.
- **Judge** (phone or tablet, in a presentation room, often standing): My queue, a scoring screen per team with a presentation timer, Schedule, Announcements, Report an issue.
- **Team** (students on phones, under stress): My team (presentation times, deliverables due, case release wave, check-in status), Schedule, Announcements, Report an issue.
- **Public** (audience and volunteers): Schedule, Announcements, Report an issue.

There is also a **Finals reveal view** that goes on a projector at the closing ceremony.

Most people will glance at this for a few seconds between other tasks. Design for the glance: what's happening now, what I have to do next, and when it's due.

## Content to design with (use this real data, not lorem ipsum)

- Event: "Vantage, UBC Sauder case competition". Case: "Rethinking the corner store: neighbourhood food access in East Vancouver".
- Run of show: 9:00 Opening, 9:15 Keynotes, 10:15 Deliverable work (paper due 11:00), 11:15 Staggered case release in 4 waves 15 min apart, 12:00 Lunch + Community Expo, 1:15 to 4:00 Round 1 and 2 presentations in Rooms A to E (7 min pitch, 3 min Q&A), 4:30 Sponsor video due, 5:00 Closing ceremony and finals.
- Teams are named after Vancouver neighbourhoods (Kitsilano, Mount Pleasant, Strathcona, Hastings-Sunrise...) from schools like UBC Sauder, SFU Beedie, UVic Gustavson, BCIT, Langara.
- Rubric, 5 criteria scored 1 to 10: Problem analysis & use of data, Feasibility & budget (the tiebreaker), Implementation plan, Community impact, Presentation & Q&A.
- Deliverables: Solution paper (11:00), Slides (4:00), Sponsor video (4:30).
- Overview numbers at 2:52 PM: 76 of 80 checked in, 14 of 15 judges present, 19 of 20 papers in (1 late, 1 missing), 54 of 120 scores in (6 overdue).
- Awards: 1st, 2nd, 3rd, Top Deliverable, Top Sponsor Video, Best Speaker.

## What's wrong with the current design

Avoid all of these. They are what makes it feel vibecoded:

1. **Default dark slate with a teal accent.** Near-black background, grey cards, one cyan accent. It has no identity and doesn't connect to UBC, Vancouver, or the case.
2. **A grid of identical KPI cards.** Each one has an icon, a label, a big number, a thin progress bar and a grey footnote. Four of them in a row is a dashboard template, not a design.
3. **Everything in a bordered rounded card.** Cards sit inside cards, and every card has the same header pattern: an icon, a title, and a ghost button on the right. Nothing stands out because everything is framed the same way.
4. **Pills and badges everywhere** ("Happening now", "Up next", "Checked in", "Missing", "Deadline", "Released", "Wave 2"). With that many coloured chips, status stops meaning anything.
5. **An icon on every label,** including spots where the word alone is clearer.
6. **Small, low-contrast text.** Body is 15px, secondary text is 12.5px grey on dark grey. That's hard to read on a phone in a bright room.
7. **A flat hierarchy.** On Overview, "Round 2 has started", the KPI grid, "Now and next", announcements and "Needs attention" all carry the same visual weight. An organizer can't tell in one second what needs action.
8. **Generic sidebar chrome.** Grouped nav ("Event day / Judging / Communication"), a role switcher, a clock, and a "Prototype" chip all compete in the top bar.

## What I want

- **A real point of view.** Choose a direction rooted in the event: editorial and print-like (a race-day programme or transit timetable), or a warm civic look tied to the East Vancouver food-access case. Give me 2 or 3 distinct directions so I can choose, and don't make any of them "dark SaaS dashboard".
- **Mainly orange.** Orange is the house colour. Use a burnt orange (around #C2410C) for the brand and every action, a brighter orange (around #FF8A3D) to mark "now", warm ink and warm off-white neutrals, and a darker crimson (around #9F1239) for problems so it doesn't blur into the orange. Every pairing must pass AA.
- **Light mode first.** It's a daytime event in bright rooms. Dark mode is optional and only for the projector view.
- **Type that does the work.** A clear type scale with a bigger base size (17 to 18px on mobile), real weight contrast, and tabular numbers for times and scores. Headings and spacing should create hierarchy instead of boxes.
- **One primary thing per screen.** For each role's home screen, decide what matters most right now (team: "You present in Room C at 2:45, slides due 4:00"; judge: "Next up: Strathcona, Room B"; organizer: "3 things need you") and make it dominant. Everything else steps back.
- **Restrained status colour.** Keep colour for real problems (overdue, missing, conflict). Use text, position or weight for normal states.
- **Time as the backbone.** The schedule and "now and next" should feel like a timeline or departure board, since this is a single day run by the clock.
- **Accessibility.** WCAG 2.2 AA contrast everywhere, including secondary text. Touch targets at least 44px. Visible focus states. Never use colour alone to carry meaning. Layouts must work at 200% zoom and on a 375px wide phone.
- **Judge scoring built for one hand.** Large tap targets for 1 to 10 scores, the rubric hint visible without a tap, the timer readable from arm's length, and a clear "submitted" state.

## Screens to mock up

Desktop (1440px) and mobile (390px) for each, unless noted:

1. Organizer Overview
2. Team home ("My team")
3. Judge queue, plus the scoring screen with the timer (mobile and tablet only)
4. Schedule (public view)
5. Results ranking (organizer)
6. Finals reveal for the projector (1920x1080, one frame)
7. Announcements

Also include a small style sheet: colour tokens with contrast ratios, the type scale, spacing, and the components (buttons, inputs, list rows, status indicator, nav for desktop and the mobile bottom bar).

## Constraints

- The prototype is a single static HTML file with CSS variables for theming (`--bg`, `--surface`, `--text`, `--accent`, etc.) and an event `CONFIG` block for colours. Keep the design achievable in plain HTML and CSS with one or two web fonts. No illustration-heavy or photo-dependent layouts.
- Keep every existing feature and role. This is a redesign of presentation, not of scope.
- Skip glassmorphism, gradients on UI chrome, emoji, decorative blobs, and "AI sparkle" styling.
