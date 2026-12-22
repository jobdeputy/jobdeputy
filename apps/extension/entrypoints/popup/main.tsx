// First, before any schema is made: an extension's policy refuses the eval Zod would try.
import '@jobdeputy/shared/no-eval';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { siteMatches } from '../../src/fill/posting.ts';
import { Popup, type Send, type SiteSwitches } from '../../src/popup.tsx';
import { readSettings } from '../../src/settings.ts';
import './style.css';

const send: Send = (request) => browser.runtime.sendMessage(request);
const siteUrl = readSettings(import.meta.env)?.siteUrl;
// #54 (decision 0020): each later job site's hosts, asked for on the person's click (Chrome asks
// them); the service worker registers the sites' script once they're granted.
const sites: SiteSwitches = {
  isOn: (site) => browser.permissions.contains({ origins: siteMatches(site) }),
  turnOn: (site) => browser.permissions.request({ origins: siteMatches(site) }),
};

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Popup
        version={browser.runtime.getManifest().version}
        send={send}
        sites={sites}
        {...(siteUrl ? { siteUrl } : {})}
      />
    </StrictMode>,
  );
}
