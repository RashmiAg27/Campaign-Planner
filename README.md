# Campaign planner for Connected University

One chat that takes a university event from an idea to a live campaign. The assistant asks, drafts and suggests. A person approves every step.

Everything is fictional. No ad platform is contacted, no money is spent, and results are simulated.

## Setup

Needs Node 22.13 or later. No database to install and no API key required.

```
npm install
npm run dev
```

Open http://localhost:5173 and choose a person. Maya and Sam are in Marketing. Jordan is an admissions advisor and is refused.

Other commands: `npm test`, `npm run typecheck`, and `npm run build` then `npm start` for a production build.

### Connect a real AI

Without a key, a simpler offline assistant runs the whole flow. It understands a fixed set of requests and says when it can't answer. For free conversation, copy `.env.example` to `.env`, do one of these, and restart:

- **Claude, by signing in:** run `ant auth login` and set `AI_PROVIDER=claude`.
- **Claude, with a key:** set `ANTHROPIC_API_KEY`.
- **Gemini:** set `GEMINI_API_KEY`. If the main model is busy, slow (over 20 seconds) or over its limit, Gemini Flash-Lite answers for the next five minutes. A free key allows very few requests a day on the main model (20 when this was written), so for a smoother demo set `GEMINI_MODEL=gemini-flash-lite-latest`.

`.env` is ignored by git. With an AI connected, your messages and the campaign's details are sent to that provider. If a call fails, the app falls back to the offline assistant or templates and says so.

## Deploy to Railway

Railway finds the build and start commands by itself, so there is no configuration file. In the Railway service:

1. Deploy from the GitHub repository.
2. Attach a volume with the mount path `/data`. The database goes there by itself. Without a volume, campaigns are lost at each deploy.
3. Set `APP_PASSWORD` (at least 10 characters). The app won't start on a public address without it.
4. Optionally set `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-flash-lite-latest`.
5. Generate a public domain.

Run a single replica, because the database is one file.

## Try it

1. Type "Open day for undergraduates on March 6 with 5,000 registrations and $1.3M", or answer the questions one at a time with the buttons.
2. Choose a campaign, then say "add a webinar about paying for college" or edit it by hand. Approve it.
3. Pick one of six designs. The ads, landing page, form and brochure are written in it.
4. Edit the Google ad and type "Guaranteed admission". Approval is blocked with the reason.
5. Approve everything and launch. A full-screen dashboard opens and the numbers start moving at once.
6. Ask "which channel is doing best?" or say "move $2,000 from LinkedIn to email" in the chat bar below the charts. **Conversation** at the top goes back to the chat.

The run up to the event plays out in 10 minutes. Set `CAMPAIGN_MINUTES` to change that.

## Architecture

```
 React UI (web/)    one chat for planning, then a live dashboard with the same chat bar
        |
      /api
        |
 app.ts             session, then the Marketing role check for every route below
        |
        |---- agent/conversation.ts    what to ask or show next, confirm buttons
        |          |
        |          |-- ai/             Claude or Gemini, behind one interface
        |          |-- agent/offline.ts   the same job without an AI
        |          |
        |     agent/tools.ts           the only actions either one can take
        |          |
 planner.ts         the rules: approval gates, checks, launch, live changes, log
    |               |                  |                 |
 db.ts           generators/        creative.ts       simulate.ts
 SQLite          templates or AI    SVG artwork       invented live results

 shared/            types, channel costs and limits, content checks
```

The assistant has no tool that approves, launches or moves live money. It can only show a button. Pressing that button runs the action through `planner.ts`, with the same checks as everything else.

## Data model

| Table | Holds |
|---|---|
| `users`, `sessions` | Demo people with a role, and their random session tokens |
| `chats`, `messages` | Each conversation, the brief so far, and the cards shown in it |
| `plans` | Brief, suggested campaigns, the chosen one (what it includes, offer, eligibility), design, status, who approved |
| `options` | One per channel: audience, reason, budget, cost per registration, selected |
| `assets` | Ads, landing page, form and brochure: content, version, draft or approved, who approved, who wrote it |
| `launches` | What went live: channel, simulated campaign ID, budget, target, URL |
| `adjustments` | Changes after launch: budget moved, channel paused or resumed |
| `audit` | User, role, time, action, target and before/after values. Database triggers reject updates and deletes |

Data lives in `data/campaigns.db`. Delete it to start again.

## Key decisions

**Campaigns are packages, not budgets.** Each suggestion combines the event with webinars, sessions, classes, tours or a brochure, plus an offer and who can take part. Offers are suggestions. Check that the university can honour one before approving it.

**You approve exactly what you saw.** Each asset has a version and each plan has a fingerprint. The server refuses an approval or launch if anything changed in between. Editing an approved asset removes its approval.

**Checks run on the server, twice.** Once at approval and again at launch. Over-limit copy can still be saved as a draft.

**The promise check is a word list, not a model.** It is predictable and explains itself. It will miss a cleverly worded promise, so a person still approves everything.

**Live results are calculated, not stored.** They depend only on the launch, the changes since and the clock. They keep moving while nobody is watching and look the same after a reload. Changes after launch affect only money not yet spent.

**The recommendation doesn't spend the whole budget.** It prices the goal plus a 10% contingency, then stops. A 5,000-registration goal comes to about $100,000 to $235,000 depending on the campaign, so most of $1.3M is left unspent.

**Costs per registration are assumptions.** Defaults are in `shared/channels.ts` and can be changed on each option: Meta $38, Google Search $78, LinkedIn $120, retargeting $30, organic $12, email $8. Public figures are thin and measure inquiries or leads, not event registrations. For scale, [UPCEA and Search Influence](https://upcea.edu/understanding-cost-per-inquiry-in-higher-education-marketing/) are cited for about $128 per undergraduate inquiry. I saw these figures in search summaries and didn't check them against the original reports, so replace the defaults with your own data.

**Organic and email count toward the budget.** They have no media cost, but they do have production and sending costs.

**Artwork is drawn in code.** SVG works offline, fits each placement, and gives six designs with three colour sets each.

**One process, few dependencies.** Express serves the API and the UI, with Node's built-in SQLite.

## Tests

`npm test` runs 41 tests, mostly through the real HTTP API: channel limits, disguised promises, consent, role refusal, the shared password, stale approvals, launch gates, live results, the whole conversation from first sentence to launch, and what happens when the AI fails. Claude and Gemini are tested with stand-in clients, not the live services.

## Known limits

- Sign-in is a person picker. A public copy has one shared password in front of it. Roles are enforced, identity isn't.
- Gemini has been run end to end with a real key. Claude hasn't.
- Artwork is illustration only: no photos or generated images.

## What I would build next

1. University single sign-on, and separate permissions for drafting, approving and launching.
2. A second, model-based review for implied promises, alongside the word list.
3. Cost per registration learned from past events instead of fixed defaults.
4. One real channel, starting with email.
5. Registrations flowing into student nurturing, with consent carried through.
