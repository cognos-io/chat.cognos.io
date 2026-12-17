# Cognos UX evaluation

[SME launch protocol and 50 variants](sme.md) · [SME results](runs/sme-01/README.md) ·
[SME scores](runs/sme-01/scores.md) ·
[Continuity and willingness to pay](runs/continuity-01/README.md) ·
[Baseline 01](runs/2026-12-17/README.md) · [Five rounds](runs/2026-12-17/hill-climb/README.md) ·
[Score history](runs/2026-12-17/hill-climb/scores.md) ·
[Seven profiles and 35 variants](profiles.md) · [Scoring and ranking](scorecard.md) ·
[Facilitator prompt](meta-prompt.md)

Use this directory to compare like for like. Never feed the previous findings into a new
participant. Run from the repository root. The report is local and makes no network requests.

## Rebuild the SME comparison

Run the following commands from the repository root. Omit the HTML path to print only the
tables. Replace 5 with an earlier round to stop there.

```sh
node --test docs/ux-evaluation/kit/score.test.mjs
node docs/ux-evaluation/kit/sme.mjs 5 /tmp/Cognos-SME-review.html
```

Use the same setup below, adding `sme` after `"$UX"` in **both** calls to `session.mjs`.
Expect 50 participant records and five panel reports. For the screenshot gallery, copy
the fixed desktop and phone PNG files to `Cognos-SME/<round>/` beside the HTML. Keep
the screenshots out of source control. The scores and quotes work without them. Follow
the [SME method](sme.md) when choosing a candidate.

To reproduce supplementary screens, set `UX_EXTRAS=1` in the Playwright environment for
rounds 1 to 5. Add `UX_ESTIMATE=1` for round 5. These capture the attachment chooser
and expanded estimate for the gallery. The app diagnostic uses the same screens every
round. Participants may explore the public plans page during their unaided task.

Each round file contains one line of metadata followed by 50 participant records and
five panel reports from the collected responses. Keep each record on a separate JSON
line. Record the revision, title, note and any answer reviews in the metadata. Record
harness faults by participant ID and zero-based trail index. Never remove genuine wrong
turns. The builder checks profile identity and recomputes selection from the raw ratings.

## Read or rebuild the original report

```sh
node --test docs/ux-evaluation/kit/score.test.mjs
node docs/ux-evaluation/kit/build.mjs docs/ux-evaluation/runs/2026-12-17 /tmp/Cognos-baseline-35.html
```

Open the HTML file. Choose a profile or theme, then an ID to see the first impression, actual
navigation, decision and app critique. Run without the last argument to print the scores only.
The builder reads two inputs.

- `responses.json` contains original synthetic judgements and sanitised click trails.
- `findings.json` contains the facilitator's outcome corrections, themes with evidence IDs,
  per-profile decisions, study conditions and editorial summary.

The written baseline is a snapshot. The interactive report calculates scores on each build.

## Run another round

Use the project toolchain, Node 24, pnpm dependencies, Playwright Chromium and normal local E2E
prerequisites. Record the revision, language, first devices, model catalogue and evidence state.
Keep web, billing and AI fixtures isolated. Use synthetic data throughout. Do not use a running
production service or a real Account. Check that no E2E overrides point to another stack.

### Start the local session

In a clean worktree with free ports 19135, 18935 and 18936, use a new private directory.
Keep this shell open. Record the directory path for the agent briefs. The helper copies a
temporary test into the suite. Move it out after the run, even if it fails.

```sh
export UX=$(mktemp -d /tmp/c35.XXXXXX)
echo "$UX"
node docs/ux-evaluation/kit/session.mjs prepare "$UX"
pnpm --dir web build
pnpm --dir web astro preview --host 127.0.0.1 --port 19135
test ! -e e2e/tests/local-ux35.spec.ts && cp "$UX/walkthrough.spec.ts" e2e/tests/local-ux35.spec.ts
export E2E_POCKETBASE_URL=https://127.0.0.1:18935
export E2E_AI_MOCK_HEALTH_URL=http://127.0.0.1:18936/health
export E2E_AI_MOCK_URL=http://127.0.0.1:18936
export E2E_POCKETBASE_DIR=./testdata/ux35/pb_data
pnpm --dir e2e exec playwright test local-ux35.spec.ts --workers=1 --reporter=line >"$UX/local.log" 2>&1 &
UX_PID=$!
```

Wait for `$UX/ready`. If the process exits early, inspect the local log privately.
The test stops after an hour. It creates the fixed app screens with the local mock, then serves
a separate browser context for each participant. The marketing site uses the local public model
catalogue. The harness blocks external destinations on that site. Do not count blocked external
links as product faults. Mark them untested and record the reason.

### Run independent participants

Follow [the facilitator prompt](meta-prompt.md). Prepare generates the brief, follow-up
question, diagnostic script and five panel briefs from the Markdown. Give each fresh agent
only this message. Substitute the printed directory and ID, for example P1d.

```text
Run one independent simulation. Read only your brief via functions.exec
text((await tools.exec_command({cmd:'cat DIRECTORY/ID.brief'})).output)
then follow its instructions. Use the specified local harness only. Do not edit repo or delegate.
```

For the design panel, reuse one untouched home capture per device. In the same shell run

```sh
node --input-type=module <<'EOF'
import {copyFileSync,readFileSync} from 'node:fs'
const dir=process.env.UX
for (const id of ['p1d','f1m']) {
  const first=JSON.parse(readFileSync(dir+'/log/'+id+'.jsonl','utf8').split('\n')[0])
  copyFileSync(first.screen,dir+'/shots/'+id.at(-1)+'-home.png')
}
EOF
```

Run Panel1d to Panel5d separately with the same wrapper. Check for all 35 frozen answers,
35 predictions, 35 reports and five design reports. Verify against the visited screenshots.
Review unsupported answers or technical faults before scoring. Do not publish local logs,
Account credentials, the E2E database or unreviewed screenshots.

### Collect and close

```sh
node docs/ux-evaluation/kit/session.mjs collect "$UX" > "$UX/responses.json"
touch "$UX/stop"
wait "$UX_PID"
mv e2e/tests/local-ux35.spec.ts "$UX/completed.spec.ts"
pnpm --dir web astro preview stop
```

Create a new dated directory under `runs`. Copy the reviewed responses there and write fresh
findings using the [baseline structure](runs/2026-12-17/findings.json). Start with an empty
`audit` object. Each override needs its ID, outcome and reason. Use full IDs in theme lists.
Rebuild and verify the figures against the raw decisions. Include an explanatory README.
Check suspected harms with the targeted browser specs in the same isolated environment.

```sh
pnpm --dir e2e exec playwright test send-review.spec.ts message-actions.spec.ts \
  text-preview.spec.ts attachments.spec.ts persona-astra.spec.ts persona-thomas.spec.ts --workers=1
```

Compare paired IDs, the count of complete and rapid answers, and the reason each decision
changed. Report changes in percentage points. Keep inconclusive cases. Version the scorecard
if weights, tasks or cut-offs change. Record any model substitution or evidence change.
An agent run can repeat the method. It cannot guarantee identical judgements or measure
human reading time. Test the actual mobile keyboard and timed recall with people separately.
