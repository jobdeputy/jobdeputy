import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LEFT_MARK } from '../src/greenhouse/fill.ts';
import { ASHBY_FORM, ashby, ashbyForm } from '../src/sites/ashby.ts';
import { fillSite, siteProgress } from '../src/sites/engine.ts';
import { LEVER_FORM, lever } from '../src/sites/lever.ts';
import { fillData } from './greenhouse-data.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');

/** A person in San Francisco (the place searches below list it). */
const data = fillData({
  person: {
    firstName: 'Sam',
    lastName: 'Example',
    email: 'sam@example.com',
    phone: { countryCode: '+1', number: '4155550100' },
    location: { city: 'San Francisco', region: 'CA', country: 'US' },
    links: { linkedin: 'https://www.linkedin.com/in/sam', github: 'https://github.com/sam' },
  },
});

const field = (root: ParentNode, selector: string) =>
  root.querySelector(selector) as HTMLInputElement;

describe("Lever's form, as served (#54, decision 0020)", () => {
  /**
   * The saved form, with what Lever's own script does for its place search: a key in the box
   * lists places after a pause, and a press on one fills the box and its hidden twin.
   */
  function leverForm(places = ['San Francisco, CA, USA', 'San Francisco, Petén, GTM']) {
    document.body.innerHTML = fixture('lever-form.html');
    const form = document.querySelector(LEVER_FORM) as HTMLFormElement;
    const box = field(form, '#location-input');
    const results = form.querySelector('.dropdown-results') as HTMLElement;
    box.addEventListener('keydown', () => {
      setTimeout(() => {
        results.innerHTML = places
          .map((place, i) => `<div class="dropdown-location" id="location-${i}">${place}</div>`)
          .join('');
      }, 30);
    });
    results.addEventListener('mousedown', (event) => {
      const place = event.target as HTMLElement;
      box.value = place.textContent ?? '';
      field(form, '#selected-location').value = JSON.stringify({ name: place.textContent });
      results.innerHTML = '';
    });
    return form;
  }

  it("reads each question with its label, Lever's own fields by name", () => {
    const slots = lever.scan(leverForm()).map(({ key, label, kind, required, multi }) => ({
      key,
      label,
      kind,
      required,
      ...(multi ? { multi } : {}),
    }));
    expect(slots.slice(0, 6)).toEqual([
      { key: 'resume', label: 'Resume/CV', kind: 'file', required: true },
      { key: 'full_name', label: 'Full name', kind: 'text', required: true },
      // Several pronouns may be ticked: the person's.
      { key: 'name:pronouns', label: 'Pronouns', kind: 'other', required: false, multi: true },
      { key: 'email', label: 'Email', kind: 'text', required: true },
      { key: 'phone', label: 'Phone', kind: 'text', required: true },
      { key: 'candidate-location', label: 'Current location', kind: 'choice', required: false },
    ]);
    expect(slots.map((slot) => slot.key)).toEqual(
      expect.arrayContaining(['gender', 'race_survey', 'veteran_status']),
    );
  });

  it('fills it: the name, contact, place, links, sponsorship and self-ID, never the rest', async () => {
    const form = leverForm();
    const report = await fillSite(lever, form, data);
    expect(field(form, '[name="name"]').value).toBe('Sam Example');
    expect(field(form, '[name="email"]').value).toBe('sam@example.com');
    expect(field(form, '[name="phone"]').value).toBe('+1 4155550100');
    expect(field(form, '#location-input').value).toBe('San Francisco, CA, USA');
    expect(field(form, '#selected-location').value).not.toBe('');
    expect(field(form, '[name="urls[LinkedIn]"]').value).toBe('https://www.linkedin.com/in/sam');
    expect(field(form, '[name="resume"]').files?.[0]?.name).toBe('Sam Example – Acme.pdf');
    // The company's own list question: "Do you require sponsorship…?" No.
    const sponsorship = [...form.querySelectorAll('select')].find((select) =>
      select.closest('.application-question')?.textContent?.includes('Sponsorship'),
    ) as HTMLSelectElement;
    expect(sponsorship.value).toBe('No');
    // Lever's race list names Hispanic or Latino with each race: "Hispanic or Latino: no".
    expect(field(form, '[name="eeo[gender]"]').value).toBe('Decline to self-identify');
    expect(field(form, '[name="eeo[race]"]').value).toBe('Asian (Not Hispanic or Latino)');
    expect(field(form, '[name="eeo[veteran]"]').value).toBe('I am not a veteran');
    // How they heard (several boxes) and the export-control question are left, outlined.
    const left = report.left.filter((one) => one.required).map((one) => one.label);
    expect(left).toEqual([
      expect.stringMatching(/^Export Control and Compliance/),
      'How did you hear about us?',
    ]);
    expect(form.querySelectorAll(`[${LEFT_MARK}]`)).toHaveLength(2);
    expect(report.files.resume).toBe('attached');
    expect(siteProgress(lever, form).answered).toBe(report.answered);
  });

  it("leaves the place empty when the person's city isn't one place in the list", async () => {
    const form = leverForm(['San Francisco, Agusan Del Sur, PHL', 'San Francisco, Petén, GTM']);
    const report = await fillSite(lever, form, data);
    expect(field(form, '#location-input').value).toBe('');
    expect(report.filled).not.toContain('Current location');
  });

  it("never changes the person's own answers", async () => {
    const form = leverForm();
    field(form, '[name="email"]').value = 'own@example.com';
    await fillSite(lever, form, data);
    expect(field(form, '[name="email"]').value).toBe('own@example.com');
  });
});

describe("Ashby's form, as served and drawn (#54, decision 0020)", () => {
  /**
   * The saved form, with what Ashby's own script does: a Yes or No button is pressed when
   * clicked (its box ticked for Yes), and typing in the place search lists places to click.
   */
  function savedAshby(
    places: (term: string) => string[] = (term) =>
      term ? ['San Francisco, California, United States', 'San Francisco, Córdoba, Argentina'] : [],
  ) {
    document.body.innerHTML = fixture('ashby-form.html');
    const root = document.querySelector(ASHBY_FORM) as HTMLElement;
    for (const group of root.querySelectorAll('.ashby-application-form-input-yesno')) {
      const buttons = [...group.querySelectorAll('button')];
      for (const button of buttons) {
        button.addEventListener('click', () => {
          for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
          (group.querySelector('input') as HTMLInputElement).checked = button.textContent === 'Yes';
        });
      }
    }
    const search = root.querySelector(
      '[data-field-path="_systemfield_location"] input[role="combobox"]',
    ) as HTMLInputElement;
    search.removeAttribute('aria-controls');
    search.addEventListener('input', () => {
      setTimeout(() => {
        const entry = search.closest('[data-field-path]') as HTMLElement;
        entry.querySelector('[role="listbox"]')?.remove();
        const list = document.createElement('ul');
        list.setAttribute('role', 'listbox');
        for (const place of places(search.value)) {
          const option = document.createElement('li');
          option.setAttribute('role', 'option');
          option.textContent = place;
          option.addEventListener('click', () => {
            search.value = place;
            list.remove();
          });
          list.append(option);
        }
        entry.append(list);
      }, 30);
    });
    return root;
  }

  it("reads the form and the self-ID survey beside it, Ashby's own fields by path", () => {
    const slots = ashby.scan(savedAshby());
    const keys = slots.map((slot) => slot.key);
    expect(keys.slice(0, 4)).toEqual(['full_name', 'email', 'phone', 'candidate-location']);
    expect(keys).toEqual(
      expect.arrayContaining(['resume', 'gender', 'race_survey', 'veteran_status']),
    );
    const sponsor = slots.find((slot) => slot.label.startsWith('Will you now or in the future'));
    expect(sponsor && { kind: sponsor.kind, required: sponsor.required }).toEqual({
      kind: 'choice',
      required: true,
    });
    // "How did you hear… (select all that apply)": several answers, the person's.
    expect(slots.find((slot) => /select all/.test(slot.label))?.multi).toBe(true);
  });

  it('fills it: name, contact, the place, the résumé, Yes and No, pronouns and self-ID', async () => {
    const root = savedAshby();
    const report = await fillSite(ashby, root, data);
    expect(field(root, '#_systemfield_name').value).toBe('Sam Example');
    expect(field(root, '#_systemfield_email').value).toBe('sam@example.com');
    expect(field(root, 'input[type="tel"]').value).toBe('+1 4155550100');
    expect(field(root, '[data-field-path="_systemfield_location"] input').value).toBe(
      'San Francisco, California, United States',
    );
    expect(field(root, '#_systemfield_resume').files?.[0]?.name).toBe('Sam Example – Acme.pdf');
    expect(report.filled).toEqual(
      expect.arrayContaining(['Gender', expect.stringMatching(/pronouns/i)]),
    );
    // Yes and No buttons: sponsorship needed? No. The office days are the person's to answer.
    const pressed = [...root.querySelectorAll('button[aria-pressed="true"]')].map((button) => [
      button.closest('[data-field-path]')?.querySelector('label')?.textContent?.slice(0, 29),
      button.textContent,
    ]);
    expect(pressed).toEqual([['Will you now or in the future', 'No']]);
    expect(report.left.map((one) => one.label)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^We work from our offices/)]),
    );
    expect(siteProgress(ashby, root).answered).toBe(report.answered);
  });

  it('searches the country when the place search lists countries only', async () => {
    // A company may ask for a country: a city lists nothing, the country lists itself.
    const root = savedAshby((term) =>
      term === 'United States' ? ['United States', 'United States Minor Outlying Islands'] : [],
    );
    const report = await fillSite(ashbyForm({ searchMs: 200 }), root, data);
    expect(field(root, '[data-field-path="_systemfield_location"] input').value).toBe(
      'United States',
    );
    expect(report.filled).toContain('Location');
  });
});
