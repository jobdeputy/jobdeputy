import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import {
  clearReportContext,
  recordError,
  recordRequestId,
  reportContext,
} from '../src/lib/report-context.ts';
import { navigate } from '../src/lib/router.ts';
import { windowWidth } from './account-menu.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  clearReportContext();
  window.history.replaceState(null, '', '/');
});

async function signedIn() {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });
  const api = createFakeApi({ delay: 0, checkMs: 0 });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await renderApp(auth, {}, api);
  await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
  return api;
}

const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
  return within(await screen.findByRole('dialog', { name: 'Report a problem' }));
};

describe('Report a problem (#164)', () => {
  it('keeps a report being written when the window gets too narrow for the side menu (#1216)', async () => {
    await signedIn();
    const sheet = await open();
    const what = () => sheet.getByLabelText('What happened?') as HTMLTextAreaElement;
    fireEvent.change(what(), { target: { value: 'The page went blank.' } });
    // The test browser says a width changed only from the second change on.
    windowWidth(1100);
    windowWidth(744);
    expect(screen.queryByRole('button', { name: 'Report a problem', hidden: true })).toBeNull();
    try {
      expect(screen.getByRole('dialog', { name: 'Report a problem' })).toBeTruthy();
      expect(what().value).toBe('The page went blank.');
    } finally {
      windowWidth(1024);
    }
  });

  it('is in the side menu, says what is sent with it, and sends it', async () => {
    await signedIn();
    recordRequestId('Hnm1=');
    recordError(new Error('Could not read the page'));
    const sheet = await open();
    // What goes with it, shown before sending: the page, never a query.
    expect(sheet.getByText(/^This page: \//)).toBeTruthy();
    expect(sheet.getByText(/App version: /)).toBeTruthy();
    expect(sheet.getByText(/Your last request to JobDeputy/)).toBeTruthy();
    // Each error as it reads (free text): seen before it is sent.
    expect(sheet.getByText(/^Error: Could not read the page/)).toBeTruthy();
    expect(sheet.getByText('Never your answers, résumés, or email.')).toBeTruthy();
    // Nothing to send yet: says why, sends nothing.
    fireEvent.click(sheet.getByRole('button', { name: 'Send report' }));
    expect(await sheet.findByText(/Say what happened/)).toBeTruthy();
    fireEvent.change(sheet.getByLabelText('What happened?'), {
      target: { value: 'Tailor did nothing.' },
    });
    fireEvent.click(sheet.getByRole('button', { name: 'Send report' }));
    expect(await sheet.findByText(/Your report is sent/)).toBeTruthy();
  });

  it('says when the day’s reports are used', async () => {
    const api = await signedIn();
    for (let i = 0; i < 5; i += 1) {
      await api.request('POST', '/me/reports', { description: `#${i}`, path: '/matches' });
    }
    const sheet = await open();
    fireEvent.change(sheet.getByLabelText('What happened?'), { target: { value: 'Again.' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(sheet.getByText(/today’s 5 reports/)).toBeTruthy());
  });

  it('forgets what it would attach once the person signs out', async () => {
    await signedIn();
    recordRequestId('Hnm9=');
    act(() => navigate('/settings'));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(reportContext().requestIds).toEqual([]));
  });

  it('shows the same sheet when reopened while a report is sending, and its answer', async () => {
    const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });
    // A slow API: the send is still on its way when the sheet is closed and reopened.
    const api = createFakeApi({ delay: 300, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(auth, {}, api);
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE }, { timeout: 5000 });
    let sheet = await open();
    fireEvent.change(sheet.getByLabelText('What happened?'), { target: { value: 'Slow.' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Send report' }));
    fireEvent.click(sheet.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    sheet = await open();
    // The same send, answered: never a fresh form that would send it twice.
    expect(
      await sheet.findByText(/Your report is sent/, undefined, { timeout: 3000 }),
    ).toBeTruthy();
  });
});
