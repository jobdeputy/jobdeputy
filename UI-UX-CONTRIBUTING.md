# UI and UX: rules for contributors

> **Critical: read this file again at the start of every new piece of UI work.** These rules change often. Don't rely on what you remember from an earlier task, an old branch or a summary: pull the latest `main` and read this file from the top before the first change. Agents too: every new task, every time.

Read this before any work labelled `ui/ux`: a new screen, a change to one, or a feature that comes with new screens. It gathers the rules from [CLAUDE.md](CLAUDE.md), [CONTRIBUTING.md](CONTRIBUTING.md), [0012](docs/decisions/0012-web-ui-styling-and-testing.md) and [testing.md](docs/testing.md) in one place. If two disagree, the decision record wins.

## 1. The brand is fixed: use only what is already in the repo

- **Colours, fonts and motion:** only the tokens in `apps/web/src/styles/tokens.css`. No new colours, no page-specific colours, no new fonts, no new easing or timing values.
- **Logo:** only the existing files (`apps/web/public/jobdeputy-mark*.svg`, `jobdeputy-animated.svg`) through the existing `BrandMark` component. Don't redraw, recolour, stretch or replace it.
- **The panda: what is fixed.** Its face, head, body, proportions and line style; its colours (tokens only); and the existing animations, which stay as they are.
- **The panda: what may be added**, with a mock-up agreed on the `ui/ux` issue like any other design: new poses and props for the same panda (a wand, a dashboard or phone in its hand, a mug), and new scenes or animations that use it. Each one:
  - is built into the existing `Panda` component (`components/deputy/panda.tsx`), so the panda is never redrawn anywhere else;
  - uses only the token colours and the existing motion timings;
  - has a calm version for reduced motion;
  - stays light enough for iPhones (see section 4).
- **The approved look** is the round 7 prototype (the archive repository's `brand/`). Match it.
- Changing anything that is fixed needs the maintainer's explicit approval in the task's issue first. Without it, the answer is no.

## 2. Before building

- Every UI task has a GitHub issue with the `ui/ux` label, and follows Research → Align → Implement (CLAUDE.md).
- Put a mock-up on the issue first: phone, tablet and desktop, by day and night, plus the empty and error states. Build only after the maintainer agrees, and record the decision on the issue.
- Design only what the task needs. Don't redesign other screens on the way.

## 3. Building

- **Styling:** Tailwind classes and the shadcn/ui components in `apps/web/src/components/ui/`. No hand-written CSS, except keyframes and the few layouts that need it, which live in `apps/web/src/styles/`.
- **Reuse before you make:** section cards (`Section`, `CARD_CLASS`), the menu, dropdowns, sheets, buttons, icons (`components/icons.tsx`) and the loading states (#17). A new shared part needs a reason in the PR.
- **Words:** every word on screen lives in `apps/web/src/copy/en.ts` (the extension's in `apps/extension/src/copy.ts`). Plain, short sentences, in the deputy's voice. Claim nothing the feature does not do, and never invent facts about the person or a job.
- **Files:** one component file per feature; split a large file when a task already changes it. Add every new or moved file to `docs/code-map.md`.
- **Data:** no real names, résumés or personal data in code, tests, fixtures or screenshots. Use the synthetic test account (Alex Morgan).

## 4. Every screen must work

- **Sizes:** a 320px phone, a 390px phone, a tablet, and desktop up to very wide screens. No sideways scroll; the header stays one row; nothing is hidden behind the phone's bottom bar; on wide or zoomed-out screens the header, page and footer line up.
- **Day and night:** every new or changed screen works in both from the start. Check the night screenshots before showing the work.
- **States:** loading, empty, error, offline, and long text (a long name, a long job title).
- **Motion:** with reduced motion, animations stop or calm down.
- **Performance:** keep it light on iPhones. Heavy blur, filters or many layers that animate at once make WebKit stop drawing, which stalls the iPhone tests.
- **Footers:** the public pages have the full footer; the set-up and the consent page have the slim one; the signed-in app pages have none (#1211).

## 5. Accessibility (required, not optional)

- Text contrast of at least 4.5:1. The axe checks in the browser tests fail below that.
- Everything works by keyboard. Focus is visible, and goes back to where it came from when a menu, sheet or chat closes.
- A control's spoken name contains its visible words. Icon-only buttons have a name.
- Links that open a new tab say so to screen readers ("(opens in a new tab)").
- Touch targets are at least 44px.
- Landmarks are in order: one header (`banner`), one `main`, named navigation.

## 6. Tests and proof

- Every new screen or part gets its own tests: unit tests (Vitest) for behaviour, and browser tests (Playwright) for layout, accessibility and real devices. Remove tests only for parts that are truly gone.
- Every fix gets a test that fails without it.
- Add every new screen to `apps/web/e2e/screens.ts` and `e2e/screenshots.spec.ts`. CI posts the phone, tablet and desktop screenshots that differ from `main`'s on the PR.
- Run `pnpm check` right after branching and before every push; run `pnpm --filter @jobdeputy/web test:e2e:pr` before pushing a web change.

## 7. Review and hand-over

- **Automatic review (required):** before asking for review, run an automatic review of the PR's changes against this file (an agent runs its tool's code review on the branch, such as `/code-review` in Claude Code or `/review` in Codex, and checks every section here; a person asks an agent to). Fix everything it finds, or say in the PR why a finding doesn't apply. Run it again after big changes.
- A senior UI review against the prototype: spacing, type sizes, alignment, colours and wording consistent with the rest of the app. Fix what it finds before hand-over.
- The PR shows the screens on phone, tablet and desktop, by day and night (the CI comment), and names the tests in *How it was tested*.
- A PR is ready only when every check is green.
