import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEFT_MARK } from '../src/greenhouse/fill.ts';
import { ASHBY_FORM, ashby, ashbyForm } from '../src/sites/ashby.ts';
import { fillSite, siteProgress, watchSite } from '../src/sites/engine.ts';
import { SITES } from '../src/sites/index.ts';
import { LEVER_FORM, lever } from '../src/sites/lever.ts';
import { answersGiven, isSubmit } from '../src/sites/new-answers.ts';
import { SMARTRECRUITERS_FORM, smartrecruiters } from '../src/sites/smartrecruiters.ts';
import { waitForForm } from '../src/sites/wait.ts';
import { fillData } from './greenhouse-data.ts';

afterEach(() => {
  vi.useRealTimers();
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

describe("what the person answered on Lever's form, as they submit it (#54, #119)", () => {
  const question = (label: string, inner: string) =>
    `<li class="application-question"><div class="application-label"><div class="text">${label}</div></div><div>${inner}</div></li>`;
  const page = () => {
    document.body.innerHTML = `<form id="application-form"><ul>
      ${question('Full name', '<input name="name" value="Sam Example">')}
      ${question('What is your favourite programming language? ✱', '<input name="cards[a][field0]" value=" TypeScript ">')}
      ${question('Which shift suits you best?', '<label><input type="radio" name="cards[a][field1]" value="Day">Day</label><label><input type="radio" name="cards[a][field1]" value="Night" checked>Night</label>')}
      ${question('Preferred contract', '<select name="cards[a][field2]"><option value="">Select…</option><option value="ft" selected>Full time</option></select>')}
      ${question('Which tools do you know?', '<label><input type="checkbox" name="cards[a][field3]" checked>Git</label>')}
      ${question('Why do you want to work here?', '<textarea name="cards[a][field4]">The mission</textarea>')}
      ${question('Anything you skipped?', '<input name="cards[a][field5]" value="">')}
      ${question('Current company', '<input name="org" value="Acme">')}
      ${question('Additional information', '<textarea name="comments">For this employer</textarea>')}
      ${question('Today’s date', '<input name="eeo[disabilitySignatureDate]" value="12/21/2026">')}
      ${question('What is your preferred first name and last name?', '<input name="cards[a][field6]" value="Sam Example">')}
      ${question('Veteran status', '<select name="eeo[veteran]"><option value="">Select…</option><option value="v" selected>I am a veteran</option></select>')}
      ${question('GitHub URL', '<input name="urls[GitHub]" value="https://github.com/sam">')}
      </ul><button id="btn-submit" type="button"><span>Submit application</span></button><button type="button" id="other">Other</button></form>`;
    return document.querySelector(LEVER_FORM) as HTMLFormElement;
  };

  it('keeps their own questions and details, never the name, Lever’s own fields, several answers or more than they said', () => {
    const { answers, details } = answersGiven(lever, page());
    expect(answers).toEqual([
      { question: 'What is your favourite programming language?', answer: 'TypeScript' },
      { question: 'Which shift suits you best?', answer: 'Night' },
      { question: 'Preferred contract', answer: 'Full time' },
    ]);
    expect(details).toEqual([
      {
        field: 'links.github',
        value: 'https://github.com/sam',
        shown: 'https://github.com/sam',
      },
    ]);
  });

  it("counts the person's click on Submit and the form's own submit, nothing a script made", () => {
    const form = page();
    const label = form.querySelector('#btn-submit span');
    const is = (type: string, target: EventTarget | null, isTrusted = true) =>
      isSubmit({ type, target, isTrusted }, form, '#btn-submit');
    // Lever's button is no submit button: its script sends the form after a CAPTCHA.
    expect(is('click', label)).toBe(true);
    expect(is('submit', form)).toBe(true);
    expect(is('click', label, false)).toBe(false);
    expect(is('submit', form, false)).toBe(false);
    expect(is('click', form.querySelector('#other'))).toBe(false);
    expect(is('submit', document.createElement('form'))).toBe(false);
  });

  it("names a button Lever's form has, as served", () => {
    document.body.innerHTML = fixture('lever-form.html');
    expect(document.querySelector(`${LEVER_FORM} ${SITES.lever.submit}`)).not.toBeNull();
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

describe("SmartRecruiters' form, as drawn (#553, decision 0020)", () => {
  /** Its components' shadow roots, as the page opens them (`innerHTML` leaves the templates). */
  function open(root: ParentNode) {
    for (const template of root.querySelectorAll<HTMLTemplateElement>(
      'template[shadowrootmode="open"]',
    )) {
      const host = template.parentElement;
      if (!host) continue;
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.append(template.content);
      template.remove();
      open(shadow);
    }
  }
  const deep = (host: Element | null | undefined, ...path: string[]): HTMLInputElement =>
    path.reduce<Element | null | undefined>(
      (at, selector) => at?.shadowRoot?.querySelector(selector),
      host,
    ) as HTMLInputElement;

  /**
   * The saved form, with what the live one does: the city search lists places after a pause, and
   * a press on one keeps it; the phone's country code moves to its list; a file is taken, its
   * input emptied, and listed below.
   */
  function form({ places = ['San Francisco, CA, US', 'San Francisco, Córdoba, Argentina'] } = {}) {
    document.body.innerHTML = fixture('smartrecruiters-form.html');
    open(document.body);
    const root = document.querySelector(SMARTRECRUITERS_FORM) as HTMLElement;
    const city = root.querySelector('spl-autocomplete') as HTMLElement;
    const cityBox = deep(city, 'spl-input', 'input');
    const menu = deep(city, '[role="listbox"]');
    cityBox.addEventListener('input', () => {
      menu.innerHTML = '';
      if (cityBox.value.length < 3) return;
      setTimeout(() => {
        for (const place of places) {
          const option = document.createElement('spl-select-option');
          option.textContent = place;
          option.addEventListener('click', () => {
            cityBox.value = place;
            menu.innerHTML = '';
          });
          menu.append(option);
        }
      }, 30);
    });
    const phone = deep(root.querySelector('spl-phone-field'), 'spl-input', 'input');
    phone.addEventListener('input', () => {
      if (phone.value.startsWith('+1')) phone.value = phone.value.slice(2).trim();
    });
    const files: Record<string, string[]> = {};
    for (const zone of root.querySelectorAll<HTMLElement>('spl-dropzone')) {
      const name = zone.dataset.test ?? '';
      const input = deep(zone, 'input');
      input.addEventListener('change', () => {
        const taken = [...(input.files ?? [])].map((file) => file.name);
        if (taken.length === 0) return;
        files[name] = taken;
        input.files = new DataTransfer().files;
        setTimeout(() => {
          const item = document.createElement('div');
          item.className = 'c-spl-file-list-item';
          item.textContent = taken.join();
          zone.shadowRoot?.append(item);
        }, 20);
      });
    }
    const box = (id: string) => deep(root.querySelector(`#${id}`), 'input, textarea');
    return { root, city: cityBox, phone, files, box };
  }

  it('reads each question inside its component, and never the "Easy Apply" file', () => {
    const slots = smartrecruiters
      .scan(form().root)
      .map(({ key, kind, required }) => `${key} ${kind}${required ? ' required' : ''}`);
    expect(slots).toEqual([
      'first_name text required',
      'last_name text required',
      'email text required',
      'confirm-email-input text required',
      'candidate-location choice required',
      'phone text',
      'id:linkedin-input text',
      'id:facebook-input text',
      'id:twitter-input text',
      'id:website-input text',
      'resume file required',
      // Written to one employer: the person's.
      'id:hiring-manager-message-input other',
    ]);
  });

  it('fills them, the email twice and the résumé where the form keeps it', async () => {
    const page = form();
    const message = 'Let the company know about your interest working there';
    const report = await fillSite(smartrecruiters, page.root, {
      ...data,
      questions: [{ question: message, answer: 'Written to another employer.' }],
    });
    expect(page.box('first-name-input').value).toBe('Sam');
    expect(page.box('last-name-input').value).toBe('Example');
    expect(page.box('email-input').value).toBe('sam@example.com');
    expect(page.box('confirm-email-input').value).toBe('sam@example.com');
    expect(page.city.value).toBe('San Francisco, CA, US');
    expect(page.phone.value).toBe('4155550100');
    expect(page.box('linkedin-input').value).toBe('https://www.linkedin.com/in/sam');
    // Taken though the form emptied its input, and once only.
    expect(report.files).toEqual({ resume: 'attached' });
    expect(Object.keys(page.files)).toEqual(['resume-upload']);
    expect(report.left.filter((one) => one.required)).toEqual([]);
    expect(page.box('hiring-manager-message-input').value).toBe('');
    expect(page.root.querySelectorAll(`[${LEFT_MARK}]`)).toHaveLength(0);
    // Filling again changes nothing.
    const again = await fillSite(smartrecruiters, page.root, data);
    expect(again.filled).toEqual([]);
    expect(again.files).toEqual({ resume: 'kept' });
  });

  it("keeps the person's own email, and repeats that one", async () => {
    const page = form();
    page.box('email-input').value = 'other@example.com';
    await fillSite(smartrecruiters, page.root, data);
    expect(page.box('email-input').value).toBe('other@example.com');
    expect(page.box('confirm-email-input').value).toBe('other@example.com');
  });

  it("leaves the city empty and outlined when none listed is the person's", async () => {
    const page = form({ places: ['San Francisco, Córdoba, Argentina'] });
    const report = await fillSite(smartrecruiters, page.root, data);
    expect(page.city.value).toBe('');
    expect(report.left.filter((one) => one.required).map((one) => one.id)).toEqual([
      'candidate-location',
    ]);
    expect(page.root.querySelector('spl-autocomplete')?.hasAttribute(LEFT_MARK)).toBe(true);
  });

  it('never puts the country in the city box when the search lists nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
    const page = form({ places: [] });
    const typed: string[] = [];
    page.city.addEventListener('input', () => typed.push(page.city.value));
    await fillSite(smartrecruiters, page.root, data);
    vi.useRealTimers();
    expect(typed).toEqual(['San Francisco', '']);
  });

  it('finds a form whose fields are drawn inside their components later', async () => {
    const page = form();
    const first = page.root.querySelector('#first-name-input') as HTMLElement;
    page.root.replaceChildren(first);
    const shadow = first.shadowRoot as ShadowRoot;
    const drawn = [...shadow.childNodes];
    shadow.replaceChildren();
    const found = waitForForm(() =>
      smartrecruiters.scan(page.root).length > 0 ? page.root : null,
    );
    // Nothing on the page itself changes from here on.
    await new Promise((resolve) => setTimeout(resolve, 50));
    shadow.replaceChildren(...drawn);
    expect(await found).toBe(page.root);
  });

  it('counts a box it cannot fill as left for the person', () => {
    const page = form();
    page.box('website-input').type = 'number';
    page.root.querySelector('#website-input')?.setAttribute('required', '');
    const left = siteProgress(smartrecruiters, page.root).left;
    expect(left).toContainEqual({ id: 'id:website-input', label: 'Website', required: true });
  });

  it('sees a résumé the person attaches, listed inside its box', async () => {
    const page = form();
    let left: string[] = [];
    const stop = watchSite(
      smartrecruiters,
      () => page.root,
      (now) => {
        left = now.left.map((one) => one.id);
      },
      '',
    );
    await vi.waitFor(() => expect(left).toContain('resume'));
    const item = document.createElement('div');
    item.className = 'c-spl-file-list-item';
    page.root.querySelector('[data-test="resume-upload"]')?.shadowRoot?.append(item);
    await vi.waitFor(() => expect(left).not.toContain('resume'));
    stop();
  });

  it("says so when the form doesn't take the résumé", async () => {
    const page = form();
    const zone = page.root.querySelector('[data-test="resume-upload"]');
    // Emptied, and never listed.
    deep(zone, 'input').addEventListener(
      'change',
      (event) => {
        event.stopImmediatePropagation();
        (event.target as HTMLInputElement).files = new DataTransfer().files;
      },
      { capture: true },
    );
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
    const report = await fillSite(smartrecruiters, page.root, data);
    vi.useRealTimers();
    expect(report.files).toEqual({ resume: 'failed' });
  });
});
