// First, before any schema is made: an extension's policy refuses the eval Zod would try.
import '@jobdeputy/shared/no-eval';
import { createRoot, type Root } from 'react-dom/client';
import { browser } from 'wxt/browser';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { ConfirmPanel } from '../../src/greenhouse/confirm.tsx';
import { type DraftsState, draftQuestions, runDrafts } from '../../src/greenhouse/drafts.ts';
import { Panel } from '../../src/greenhouse/panel.tsx';
import { runFill } from '../../src/greenhouse/run.ts';
import type { ContentRequest } from '../../src/messages.ts';
import type { NewAnswersState, SaveAnswersResult } from '../../src/new-answers.ts';
import type { Application } from '../../src/record.ts';
import { sitePage } from '../../src/sites/drafts.ts';
import { fillSite, goToSlot, watchSite } from '../../src/sites/engine.ts';
import { siteAt } from '../../src/sites/index.ts';
import { answersGiven, isSubmit } from '../../src/sites/new-answers.ts';
import { waitForForm } from '../../src/sites/wait.ts';
// Built into the script and set in the shadow root, as on Greenhouse's forms.
import css from '../greenhouse.content/style.css?inline';

const NAVIGATION_WAIT_MS = 5_000;

/**
 * #54 (decision 0020): the panel on Lever's, Ashby's and SmartRecruiters' application forms, as on Greenhouse's.
 * Registered at runtime, never in the manifest: only on the hosts the person turned on in the
 * popup (each an optional host), so `matches` is empty here and the service worker gives them.
 * The page script never sees a token: it asks the worker for the answers, which takes the job
 * from this frame's address. Ashby moves between a posting and its form without loading a page,
 * so the panel follows the address.
 */
export default defineContentScript({
  registration: 'runtime',
  allFrames: true,
  runAt: 'document_idle',
  cssInjectionMode: 'manual',
  async main(ctx) {
    const site = siteAt(location.href);
    if (!site) return;
    const embedded = window.top !== window;
    const findRoot = () => document.querySelector<HTMLElement>(site.root);
    let ui: ShadowRootContentScriptUi<Root> | null = null;
    let shown = 0;
    let on: string | null = null;
    let onRoot: HTMLElement | null = null;

    const ask = async (request: ContentRequest) => {
      try {
        return await browser.runtime.sendMessage(request);
      } catch {
        return null;
      }
    };

    const waitForRoot = (previous: HTMLElement | null) =>
      waitForForm(() => {
        const root = findRoot();
        return root && root !== previous && site.form.scan(root).length > 0 ? root : null;
      });

    /** Lever's page after a submit: "Mark as applied?", as on Greenhouse's. */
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
            <ConfirmPanel
              read={() => ask({ type: 'application' }) as Promise<Application | null>}
              record={() => ask({ type: 'record-application' }) as Promise<Application | null>}
              answers={{
                read: () => ask({ type: 'new-answers' }) as Promise<NewAnswersState | null>,
                save: (questions, fields) =>
                  ask({
                    type: 'save-answers',
                    questions,
                    fields,
                  }) as Promise<SaveAnswersResult | null>,
                forget: () => void ask({ type: 'forget-answers' }),
              }}
            />,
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

    async function show(address: string) {
      const confirmed = embedded ? null : (site?.confirmation?.(address) ?? null);
      if (confirmed) {
        const key = `confirm:${confirmed.companyKey}/${confirmed.postingId}`;
        if (key === on && ui) return;
        const at = ++shown;
        on = key;
        onRoot = null;
        ui?.remove();
        ui = null;
        await showConfirmation(at);
        return;
      }
      const posting = site?.posting(address) ?? null;
      const key = posting ? `${posting.companyKey}/${posting.postingId}` : null;
      if (key !== null && key === on && ui) return;
      const at = ++shown;
      const previous = on !== null && key !== on ? onRoot : null;
      on = key;
      onRoot = null;
      ui?.remove();
      ui = null;
      if (!posting || !site) return;
      const root = await waitForRoot(previous);
      if (!root || ctx.isInvalid || at !== shown) return;
      const form = site.form;
      const current = () => findRoot() ?? root;
      const page = sitePage(form, address, document);
      const drafting: DraftsState = { refused: new Set() };
      const next = await createShadowRootUi<Root>(ctx, {
        name: 'jobdeputy-panel',
        css,
        mode: 'open',
        position: 'inline',
        anchor: embedded ? root : 'body',
        append: embedded ? 'before' : 'last',
        onMount(container, _shadow, host) {
          const orange = () => getComputedStyle(host).getPropertyValue('--color-orange').trim();
          const panel = createRoot(container);
          panel.render(
            <Panel
              embedded={embedded}
              sendsFile={site.sendsFileAtOnce === true}
              // Only the tab Auto apply opened for this job, once (the worker says).
              {...(embedded
                ? {}
                : { autoFill: async () => (await ask({ type: 'auto-fill' })) === true })}
              goTo={(id) => goToSlot(form, current(), id)}
              watchProgress={(onChange) => watchSite(form, current, onChange, orange())}
              fillForm={() =>
                runFill(
                  current(),
                  (request) => browser.runtime.sendMessage(request),
                  orange(),
                  (data) => fillSite(form, current(), data),
                )
              }
              // #160: AI drafts of the form's open questions, outlined in the panel's blue.
              {...(site.drafts
                ? {
                    drafts: {
                      count: () => draftQuestions(current(), drafting.refused, page.fields).length,
                      pending: () => drafting.pending !== undefined,
                      run: () =>
                        runDrafts(
                          current,
                          document,
                          posting.companyKey,
                          (request) => browser.runtime.sendMessage(request),
                          getComputedStyle(host).getPropertyValue('--color-blue').trim(),
                          drafting,
                          undefined,
                          // Stops once this panel is gone (another posting, the extension reloaded).
                          () => at === shown && !ctx.isInvalid,
                          page,
                        ),
                    },
                  }
                : {})}
            />,
          );
          return panel;
        },
        onRemove(panel) {
          panel?.unmount();
        },
      });
      if (at !== shown) return;
      onRoot = root;
      ui = next;
      ui.mount();
    }

    // #119: as the person submits, what they answered themselves waits for the page after it,
    // which offers to save the new ones. Read in the capture phase, before the page's own code.
    const { submit } = site;
    if (submit && !embedded) {
      const keep = (event: Event) => {
        const root = findRoot();
        if (!root || !site.posting(location.href) || !isSubmit(event, root, submit)) return;
        void ask({ type: 'form-answers', ...answersGiven(site.form, root) });
      };
      ctx.addEventListener(document, 'click', keep, { capture: true });
      ctx.addEventListener(document, 'submit', keep, { capture: true });
    }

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
