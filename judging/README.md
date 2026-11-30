# Appertain Metro judging site

The judging website for Appertain Metro. Judges sign in with a link or code on their own phones, score their room's teams, and keep working when the wifi drops. Admins set up the event, watch scoring live, fix mistakes, pick finalists and publish the winners.

This site is separate from the team/schedule platform. Students and the public never use it. The only public page is `/winners`, and it stays empty until an admin presses Publish.

- **Judges:** `https://your-site/j/THEIRCODE`, or the home page plus their 8-character code
- **Admins:** `https://your-site/admin`
- **Winners (after publishing):** `https://your-site/winners`

---

## 1. Put it online (one time, about 15 minutes)

It runs on Cloudflare's free plan: one Worker for the pages and API, plus one D1 database. There's nothing else to pay for or maintain.

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and [Node.js](https://nodejs.org) 20 or newer. Then, in a terminal, inside this `judging` folder:

```powershell
npm install
```

```powershell
npx wrangler login
```

```powershell
npx wrangler d1 create appertain-judging
```

The last command prints a `database_id`. Open `wrangler.jsonc` and paste it into the `"database_id"` line (it's already there, commented out). Remove the `//` in front of it.

Next, choose a **setup code**: a long, random phrase that only you know. It's needed once, to create the first admin account.

```powershell
npx wrangler secret put SETUP_CODE
```

```powershell
npx wrangler deploy
```

Wrangler prints your site's address, such as `https://appertain-judging.yourname.workers.dev`. Open `/admin` there, enter the setup code, and create your admin account. The database sets itself up on that first visit.

> **Custom address.** To use something like `judge.adoptourcommunity.org`, add it under the Worker's **Settings → Domains & Routes** in the Cloudflare dashboard.
>
> **Updating later.** After any change to the files, run `npx wrangler deploy` again. Scores and settings are kept.

### Or: host it on Vercel

The same code also runs on Vercel, using a free [Turso](https://turso.tech) database in place of Cloudflare D1. `vercel.json` and `api/index.js` handle this; nothing else changes.

1. In Vercel, import the GitHub repo and set **Root Directory** to `judging`. Leave the framework as "Other" with no build command.
2. In the project, open **Storage → Create Database → Turso** and connect it to the project. This adds `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for you.
3. Under **Settings → Environment Variables**, add `SETUP_CODE` (any long random phrase).
4. Redeploy, then open `/admin` on your site to create the first admin.

## 2. Set up the event (under an hour)

Sign in at `/admin`. The **Live** page shows a checklist with a **Fix** button next to anything left to do.

1. **Setup → Event.** Name, date, venue and the help line judges see ("Find an organizer at…").
2. **Setup → Rooms.** Rooms A to E with where they are. Importing a schedule creates missing rooms for you.
3. **Setup → Scoring forms.** The presentation rubric from the brief is already in. The Deliverable and Spotlight rubrics are placeholders, so edit them to match how the exec team will mark entries.
4. **Teams → Import teams.** Export the team list from the team platform as a CSV (see the formats below).
5. **Teams → Schedule → Import schedule.** One row per team per round, plus Deliverable and Spotlight links if you have them.
6. **Judges → Import.** Names, emails, organizations, their room for each round, and any conflicts of interest.
7. Read the **warnings** on Live and Judges. They catch empty rooms, teams that would see the same judge twice, and rooms where conflicts leave fewer than two judges.
8. **Send judges their links.** Use the mail icon on each row (it opens your email app with the message written and marks them as sent), download **Links CSV** for a mail merge, or print **cards** with QR codes.

Want to practise first? **Setup → Practice data → Load sample event** creates a made-up event with 22 teams and 19 judges. Clear it before importing the real data.

## 3. On the day

| When | What to do |
|---|---|
| Round 1 starts | **Live → Open Round 1.** Judges see their room only once a round is open. |
| During a round | Keep **Live** open. It refreshes by itself. Red cells and the alert list show scores not submitted 10 minutes after the slot ended (change the timing in Setup). |
| A room runs late | **Teams → Schedule → Shift times.** Move a whole round, or one room, by a number of minutes. Judges see it straight away. |
| A judge's phone dies | Select their cell on Live → **Enter score**, then type it from a paper sheet. It's logged as entered by you. |
| A judge made a mistake | Select the cell → **Unlock** so they can fix it, or **Edit** it yourself. Every change is logged with who, when and why. |
| A judge lost their link | **Judges → Copy link**, or read them the code from the table. |
| Round ends | **Close round.** Judges can still see their scores but not change them. Then open Round 2. |
| After Round 2 | **Results.** Check that all scores are in. Choose raw or normalized ranking, settle any tie flagged in red, then **Confirm finalists**. They're added to Finals with times. |
| Finals | Open Finals for the extended panel. Results → Finals fills in as they submit. |
| Before closing | The exec team marks each team's entry on **Teams → Deliverables** (one mark per team, judges never see these). Then **Best Speaker** (pick from the nominations) and **Publish**. |
| Closing ceremony | Open `/winners` on the projector laptop → **Present**. Space or → goes forward, ← back, Esc exits. |

**Bad wifi.** Judges don't need to do anything. Every tap is saved on their phone first. When the connection drops, the top bar says **Offline** and scores keep saving. They send by themselves when the phone reconnects, even after a page reload. A submitted score locks on the phone straight away. The only thing to tell judges: *don't sign out while it says something is waiting to send.*

**Head judges** (tick "Head judge" on Judges) also see their room's totals, but only once every judge in the room has submitted every team.

## 4. After the event

- **Export** has CSVs for raw scores (with private notes), rankings, comments to teams, Best Speaker nominations, judges and links, and the full change log.
- **Export → Feedback sheets** prints one page per team, with criterion averages and the judges' comments. Use "Save as PDF" in the print window. Judges appear as Judge A, B, C, and **private notes are never included.**
- **Setup → Archive and start next year** makes this event read-only and starts a fresh one. You can copy over the rooms, rubrics and settings. Archived events stay viewable and exportable from Setup → Events.

## 5. CSV formats

Header names can be in any order, and the capitalization doesn't matter. Extra columns are ignored. Every import shows a preview with any problems before anything is saved, and each import has a **Download a template** link.

**Teams**

| Team | School | Members |
|---|---|---|
| Burnaby | Example Secondary | Student One; Student Two; Student Three |

Members can also be in separate `Member 1`, `Member 2`… columns. Re-importing a team with the same name updates it.

**Schedule**

| Round | Room | Start | Team | Link |
|---|---|---|---|---|
| Round 1 | Room A | 1:15 PM | Burnaby | |
| Round 2 | Room D | 2:45 PM | Burnaby | |
| Deliverable | | | Burnaby | https://… |

`Round` can be the full name or `R1`/`1`. `Room` can be `A` or `Room A`. `Start` accepts `1:15 PM`, `13:15` or `1:15`, and a bare hour from 1 to 7 counts as afternoon. Two teams in the same room at the same time are flagged.

**Judges**

| Name | Email | Organization | Role | Round 1 | Round 2 | Finals | Conflicts |
|---|---|---|---|---|---|---|---|---|---|
| Jane Doe | jane@example.com | Example Co | Judge | Room A | Room C | yes | Surrey; Delta |

- **Round columns:** match your round names. Put a room for preliminary rounds, and `yes` for the Finals panel. Deliverable and Spotlight are marked by the exec team, so they don't get judge columns.
- **Role:** `Head judge` or `Judge`.
- **Updating:** judges are matched by email, then by name.

## 6. Change the colours

Every colour, font size and corner radius is in **`public/css/tokens.css`**. To re-theme, change the `--accent` values (brand orange) and `--now` values (the "presenting now" highlight). Then run `node test/contrast.mjs`, which checks every text colour still meets WCAG AA contrast, and deploy.

## 7. Scoring rules (what the site calculates)

- **Weighted total:** each criterion's score ÷ its maximum × its weight, giving a total out of 100.
- **Preliminary score:** the average of a team's Round 1 and Round 2 averages. The rounds count equally by default; change "weight" in Setup → Rounds to change that.
- **Normalization (optional, off by default):** each judge's totals are adjusted against that judge's own average and spread, so harsh and generous panels count equally. Results always shows both rankings.
- **Ties:** broken by the higher average on Clear numbers, then Local empathy (set per rubric). If teams are still level, an admin decides with the arrows on Results.
- **Final places:** finals scores decide 1st to 3rd. Top Deliverable and Top Spotlight come from the exec team's mark for each entry (one per team), using their own rubrics.
- **Drafts never count.** Only submitted scores do.

## 8. Privacy and security

- **Access codes:** judges sign in with an 8-character code (no look-alike characters). It's swapped for a private cookie, and the code is removed from the address bar. **New code** on Judges signs a judge out everywhere.
- **What judges see:** the server only ever sends a judge their own assignments and their own scores. They never see rankings or other judges' scores (head judges excepted, as above).
- **Admin passwords:** hashed. Logins are rate-limited.
- **Private notes:** only admins see them. They're never on feedback sheets or the winners page.
- **The change log:** every submit, edit, unlock, lock and delete is recorded with the old and new values.
- **Search engines:** all pages tell them not to index the site.

## 9. For developers

```powershell
npm install
```

```powershell
Copy-Item .dev.vars.example .dev.vars
```

Put a SETUP_CODE in `.dev.vars`, then:

```powershell
npm run dev
```

The local server runs on http://localhost:8787 with its own local database in `.wrangler/`.

- `npm test`: scoring, ranking, normalization and time-parsing tests (no server needed)
- `npm run smoke`: end-to-end API checks against the local server. **It clears and reloads the local event.** It reads `DEV_ADMIN_PASSWORD` from `.dev.vars`.
- `node test/contrast.mjs`: colour contrast checks

There's no build step. The front end is plain HTML, CSS and JavaScript modules in `public/`.

| Path | What it is |
|---|---|
| `src/worker.js` | API: sign-in, judge scoring, admin actions, imports, publishing |
| `src/db.js` | Database tables (created automatically) and defaults for a new event |
| `src/auth.js`, `src/sample.js` | Codes, passwords and rate limits; the practice event |
| `public/js/lib/scoring.js` | Totals, averages, normalization, tie-breaks. Shared by the server and browser |
| `public/js/judge/` | Judge app, including the offline store in `store.js` |
| `public/js/admin/` | Admin pages |
| `public/sw.js` | Lets the judge app reload without a connection |
| `public/css/tokens.css` | Colours and type |

**Free-plan headroom.** A busy event day here is roughly 25 judges plus 3 admin laptops open all day. That comes to:
- at most about 50,000 requests, against a limit of 100,000 a day
- about 1 to 2 million database rows read, against 5 million
- about 40,000 rows written, against 100,000

Judges refresh once a minute and only fetch their own data. Admin screens fetch only the scores that changed. If you want a safety margin on the day, Cloudflare's Workers Paid plan ($5 a month, cancel any time) raises every limit by a lot.
