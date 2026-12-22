// First, before any schema is made: an extension's policy refuses the eval Zod would try.
import '@jobdeputy/shared/no-eval';
import type { FillInField } from '@jobdeputy/shared/fill-ins';
import { createRoot, type Root } from 'react-dom/client';
import { browser } from 'wxt/browser';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  GREENHOUSE_MATCHES,
  greenhouseConfirmation,
  greenhousePosting,
} from '../../src/fill/posting.ts';
import { ConfirmPanel } from '../../src/greenhouse/confirm.tsx';
import { type DraftsState, draftQuestions, runDrafts } from '../../src/greenhouse/drafts.ts';
import { watchProgress } from '../../src/greenhouse/fill.ts';
import { collectNewAnswers, collectProfileDetails } from '../../src/greenhouse/new-answers.ts';
import { Panel } from '../../src/greenhouse/panel.tsx';
import { runFill } from '../../src/greenhouse/run.ts';
import type { ContentRequest } from '../../src/messages.ts';
import type { NewAnswersState, SaveAnswersResult } from '../../src/new-answers.ts';
import type { Application } from '../../src/record.ts';
// Built into the script and set in the shadow root: no file the page could load (no
// web_accessible_resources, which the manifest check refuses).
import css from './style.css?inline';

/** How long a form may take to appear after the page loads. */
const FORM_WAIT_MS = 10_000;
/** How long an announced navigation may take to change the address before it's ignored. */
const NAVIGATION_WAIT_MS = 5_000;

const findForm = () => document.querySelector<HTMLFormElement>('form#application-form');

/**
 * The application form, once the page shows it (null if it never does: not an application).
 * After a move from one job to another, not the previous job's form, which the board may not
 * have replaced yet.
 */
function waitForForm(previous: HTMLFormElement | null = null): Promise<HTMLFormElement | null> {
  const find = () => {
    const form = findForm();
    return form && form !== previous ? form : null;
  };
  const now = find();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const form = find();
      if (form) {
        observer.disconnect();
        clearTimeout(timer);
        resolve(form);
      }
    });
    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, FORM_WAIT_MS);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
}

/**
 * #54 PR C (decision 0020): on a Greenhouse application form, including one a company site
 * embeds in a frame, the panel that fills it. The page script never sees a token: it asks the
 * service worker for the answers, which takes the job from this frame's address. Greenhouse's
 * board moves between pages without loading them, so the panel follows each address: it goes
 * away on a page that isn't an application and comes back with the next form.
 */
export default defineContentScript({
  matches: [...GREENHOUSE_MATCHES],
  allFrames: true,
  runAt: 'document_idle',
  cssInjectionMode: 'manual',
  async main(ctx) {
    const embedded = window.top !== window;
    let ui: ShadowRootContentScriptUi<Root> | null = null;
    /** Counts each address shown, so a slower earlier one never mounts over a later one. */
    let shown = 0;
    const goTo = (id: string) => {
      const field =
        document.getElementById(id) ?? document.getElementsByName(id.replace(/^name:/, ''))[0];
      field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      field?.focus({ preventScroll: true });
    };

    /** The posting the panel is on (`companyKey/postingId`), or null, and its form. */
    let on: string | null = null;
    let onForm: HTMLFormElement | null = null;

    const ask = async (request: ContentRequest) => {
      try {
        return await browser.runtime.sendMessage(request);
      } catch {
        return null;
      }
    };
    const readApplication = () => ask({ type: 'application' }) as Promise<Application | null>;
    const recordApplication = () =>
      ask({ type: 'record-application' }) as Promise<Application | null>;
    const autoFill = async () => (await ask({ type: 'auto-fill' })) === true;
    // #119: "Save N new answers?" on the confirmation page.
    const newAnswers = {
      read: () => ask({ type: 'new-answers' }) as Promise<NewAnswersState | null>,
      save: (questions: string[], fields: FillInField[]) =>
        ask({ type: 'save-answers', questions, fields }) as Promise<SaveAnswersResult | null>,
      forget: () => void ask({ type: 'forget-answers' }),
    };

    /** #54 PR D: Greenhouse's confirmation page, in the board's own tab: "Mark as applied?". */
    async function showConfirmation(at: number) {
      const next = await createShadowRootUi<Root>(ctx, {
        name: 'jobdeputy-panel',
        css,
        mode: 'open',
        position: 'inline',
        anchor: 'body',
        append: 'last',
        onMount(container) {
          const root = createRoot(container);
          root.render(
            <ConfirmPanel read={readApplication} record={recordApplication} answers={newAnswers} />,
          );
          return root;
        },
        onRemove(root) {
          root?.unmount();
        },
      });
      if (at !== shown || ctx.isInvalid) return;
      ui = next;
      ui.mount();
    }

    /** `address`: the page's new one (it can arrive before `location` shows it). */
    async function show(address: string) {
      const confirmed = embedded ? null : greenhouseConfirmation(address);
      if (confirmed) {
        const key = `confirm:${confirmed.companyKey}/${confirmed.postingId}`;
        if (key === on && ui) return;
        const at = ++shown;
        on = key;
        onForm = null;
        ui?.remove();
        ui = null;
        await showConfirmation(at);
        return;
      }
      const posting = greenhousePosting(address);
      const key = posting ? `${posting.companyKey}/${posting.postingId}` : null;
      // The same job (only its #hash or ?query changed): the panel, and what it says, stay.
      if (key !== null && key === on && ui) return;
      const at = ++shown;
      const previous = on !== null && key !== on ? onForm : null;
      on = key;
      onForm = null;
      ui?.remove();
      ui = null;
      if (!posting) return;
      const form = await waitForForm(previous);
      if (!form || ctx.isInvalid || at !== shown) return;
      // #160: this panel's drafting (a run still going, the questions with no honest answer).
      const drafting: DraftsState = { refused: new Set() };
      const next = await createShadowRootUi<Root>(ctx, {
        name: 'jobdeputy-panel',
        css,
        mode: 'open',
        position: 'inline',
        anchor: embedded ? form : 'body',
        append: embedded ? 'before' : 'last',
        onMount(container, _shadow, host) {
          const root = createRoot(container);
          root.render(
            <Panel
              embedded={embedded}
              // Only the tab's own form: an embed's top frame is the company's page.
              {...(embedded ? {} : { autoFill })}
              goTo={goTo}
              watchProgress={(onChange) => watchProgress(() => findForm() ?? form, onChange)}
              // The form on the page now (the page may have drawn it again), and the outline in
              // the panel's own token colour.
              fillForm={() =>
                runFill(
                  findForm() ?? form,
                  (request) => browser.runtime.sendMessage(request),
                  getComputedStyle(host).getPropertyValue('--color-orange').trim(),
                )
              }
              // #160: AI drafts of the form's open questions, outlined in the panel's blue.
              drafts={{
                count: () => draftQuestions(findForm() ?? form, drafting.refused).length,
                pending: () => drafting.pending !== undefined,
                run: () =>
                  runDrafts(
                    () => findForm() ?? form,
                    document,
                    posting.companyKey,
                    (request) => browser.runtime.sendMessage(request),
                    getComputedStyle(host).getPropertyValue('--color-blue').trim(),
                    drafting,
                    undefined,
                    // Stops once this panel is gone (another posting, the extension reloaded).
                    () => at === shown && !ctx.isInvalid,
                  ),
              }}
            />,
          );
          return root;
        },
        onRemove(root) {
          root?.unmount();
        },
      });
      if (at !== shown) return;
      onForm = form;
      ui = next;
      ui.mount();
    }

    // #119: as the form is submitted (the person's own click), the questions they answered
    // themselves wait for its confirmation page, which offers to save the new ones. Read in the
    // capture phase, before the page's own handler sends the form on.
    ctx.addEventListener(
      document,
      'submit',
      (event) => {
        const form = event.target;
        // A submit the browser made (a page's dispatched event is ignored). A page's script can
        // still submit with `requestSubmit()`: what protects the person is that nothing is saved
        // without their own click on Save, seeing each answer.
        // Only Greenhouse's own board has a confirmation page to ask on: an embed keeps nothing.
        if (!event.isTrusted || embedded) return;
        if (!(form instanceof HTMLFormElement) || on === null || on.startsWith('confirm:')) return;
        if (form !== onForm && form !== findForm()) return;
        void ask({
          type: 'form-answers',
          answers: collectNewAnswers(form),
          details: collectProfileDetails(form),
        });
      },
      { capture: true },
    );

    // The board's navigation is announced before it happens, and some never do (a download
    // link, a stopped load): acted on only once the page's address is the new one.
    ctx.addEventListener(window, 'wxt:locationchange', (event) => {
      const target = event.newUrl.href;
      const until = Date.now() + NAVIGATION_WAIT_MS;
      const check = () => {
        if (ctx.isInvalid) return;
        if (location.href === target) void show(target);
        else if (Date.now() < until) requestAnimationFrame(check);
      };
      check();
    });
    await show(location.href);
  },
});
