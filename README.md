# Campaign planner for Connected University

A marketing user turns an event brief into approved, ready-to-launch campaigns. This is one slice of EDMO 360: software drafts the work, and people approve what matters.

Everything is fictional. No ad platform is contacted, no money is spent, and results are simulated.

## Setup

Needs Node 22.13 or later. No database to install and no API key required.

```
npm install
npm run dev
```

Open http://localhost:5173 and choose a person. Maya and Sam are in Marketing. Jordan is an admissions advisor and is refused.

Other commands: `npm test`, `npm run typecheck`, and `npm run build` then `npm start` for a production build.

### Optional: write copy with Claude

Copy `.env.example` to `.env`, set `TEXT_PROVIDER=claude` and add `ANTHROPIC_API_KEY`. `.env` is ignored by git. If a call fails or is refused, the app uses templates for that piece and says so on the draft.

## Try it in two minutes

1. Start from the example **Undergraduate open day, 5,000 registrations**, then choose **Recommend campaigns**.
2. Compare the three approaches, change a budget and watch the goal bar move. Approve the plan.
3. In Drafts, type more than 30 characters into a Google headline, or "Guaranteed admission". Approval is blocked with the reason. Remove the form's email consent to see the third check.
4. Approve all the assets, launch, then move the simulated clock forward.
5. Or open **Plan by chat** and say "Plan a webinar for the Online MBA on Jan 14 with $4,000".

## Architecture

```
 React UI (web/)                    Chat panel
   steps, previews, live checks       plain language in, confirm buttons out
          |                                   |
          +------------- /api ----------------+
                           |
 app.ts      session, then Marketing role check for every planner route
                           |
 planner.ts  the rules: approval gates, checks, launch, audit
    |              |                |                |
 SQLite       generators/      creative.ts      simulate.ts
 (db.ts)      TextGenerator    SVG artwork      invented results
              |- template.ts
              '- claude.ts

 shared/     types, channel costs and limits, budget maths, content checks
             (used by both sides; the server's answer is the one that counts)
```

`chat.ts` calls the same `Planner` as the REST routes. For an approval or launch it only returns a button, and that button calls the normal endpoint.

## Data model

| Table | Holds |
|---|---|
| `users`, `sessions` | Demo people with a role, and their random session tokens |
| `plans` | Brief (JSON), status (`planning`, `approved`, `launched`), approach, message, artwork style, who approved |
| `options` | One per channel: audience, reason, budget, cost per registration, selected |
| `assets` | Ad copy per channel, landing page and form: content (JSON), version, draft or approved, who approved, who wrote it |
| `launches` | What went live: channel, simulated campaign ID, budget, target, URL |
| `audit` | User, role, time, action, target and before/after values. Database triggers reject updates and deletes |
| `chat_messages` | Chat history per user |

Data lives in `data/planner.db`. Delete that folder to start again.

## Key decisions

**You approve exactly what you saw.** Each asset has a version and each plan has a fingerprint. Approving or launching sends it back, and the server refuses if anything changed in between. Editing or regenerating an approved asset removes its approval.

**Checks run on the server, twice.** Once at approval and again at launch, in case a rule or the data changed. Over-limit copy can still be saved as a draft, because people need to save work in progress.

**The promise check is a word list, not a model.** It is predictable, testable and explains itself. It handles spacing and hidden-character tricks, and allows "does not guarantee admission". It will miss a cleverly worded promise, so a person still approves everything.

**The recommendation doesn't spend the whole budget.** It prices the goal plus a 10% contingency, then stops. A 5,000-registration goal with a $1.3M budget needs about $233,000 at the default costs, so the rest is shown as unspent. $1.3M looks more like a year's marketing budget than one event's.

**Costs per registration are assumptions.** Defaults are in `shared/channels.ts` and can be changed on each option: Meta $38, Google Search $78, LinkedIn $120, retargeting $30, organic $12, email $8. Public figures are thin and measure inquiries or leads, not event registrations. For scale, [UPCEA and Search Influence](https://upcea.edu/understanding-cost-per-inquiry-in-higher-education-marketing/) are cited for about $128 per undergraduate inquiry. I saw these figures in search summaries and didn't check them against the original reports, so replace the defaults with your own data.

**Organic and email count toward the budget.** They have no media cost, but they do have production and sending costs.

**Artwork is drawn in code.** SVG works offline, fits each placement and changes when you regenerate. Three styles and four colour sets, one per message.

**One process, few dependencies.** Express serves the API and the UI, with Node's built-in SQLite. SQLite calls are synchronous, so a gate check and its write can't be interleaved.

## Tests

`npm test` runs 23 tests, mostly through the real HTTP API: exact channel limits, disguised promises, consent, every template against every check, advisor refusal on 18 routes, stale approvals, launch gates, audit immutability, time zones, and chat never approving by itself. The Claude provider is tested with a stand-in client, not the live API.

## Known limits

- Sign-in is a person picker with no password. Roles are enforced, identity isn't.
- The chat understands a fixed set of phrases, not free conversation.
- Artwork is illustration only: no photos or generated images.
- The connected tools are switches, not real connections.

## What I would build next

1. University single sign-on, and separate permissions for drafting, approving and launching, so nobody approves their own copy.
2. A second, model-based review for implied promises, alongside the word list.
3. Cost per registration learned from past events instead of fixed defaults.
4. One real channel, starting with email, behind a publisher interface like the one for text.
5. Registrations flowing into student nurturing, with consent carried through.
6. Budget changes after launch, with their own approval.
