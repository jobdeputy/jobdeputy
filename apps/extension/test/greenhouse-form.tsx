import { useState } from 'react';
import Select from 'react-select';
import AsyncSelect from 'react-select/async';

/**
 * A Greenhouse-shaped application form for the filler's tests, built with the same widget its
 * choice questions use (react-select, `select__` classes, the field's ID as input and instance
 * ID), so choosing is tested against the real thing. Race shows only after "Hispanic or
 * Latino: No", as on Greenhouse's self-ID section.
 */
const yesNo = ['Yes', 'No'];
const DECLINE = 'Decline To Self Identify';

function Choice({
  id,
  label,
  options,
  required = false,
  multi = false,
  chosen,
  onPick,
  pressToOpen = false,
}: {
  id: string;
  label: string;
  options: string[];
  required?: boolean;
  /** Several answers (react-select's isMulti). */
  multi?: boolean;
  /** What the person already chose. */
  chosen?: string[];
  onPick?: (value: string) => void;
  /**
   * As job-boards.greenhouse.io's own selects: the menu opens on a press's mouseup on the
   * control, and the keys react-select opens with (ArrowDown) open nothing.
   */
  pressToOpen?: boolean;
}) {
  const asOption = (o: string) => ({ value: o, label: o });
  const [open, setOpen] = useState(false);
  return (
    <div className="field-wrapper">
      <div className="select__container">
        <label id={`${id}-label`} htmlFor={id} className="label select__label">
          {label}
          {required ? <span className="required">*</span> : null}
        </label>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the page's own press handler, mimicked. */}
        <div className="select-shell" onMouseUp={pressToOpen ? () => setOpen(!open) : undefined}>
          <Select
            inputId={id}
            instanceId={id}
            classNamePrefix="select"
            aria-labelledby={`${id}-label`}
            required={required}
            isMulti={multi}
            {...(chosen ? { defaultValue: chosen.map(asOption) } : {})}
            {...(pressToOpen ? { menuIsOpen: open, onMenuClose: () => setOpen(false) } : {})}
            options={options.map(asOption)}
            onChange={(option) => onPick?.(option && 'value' in option ? String(option.value) : '')}
          />
        </div>
      </div>
    </div>
  );
}

/** The places Greenhouse's place search knows, for the test's search (as its geocoder words them). */
const PLACES = [
  'Austin, Texas, United States',
  'Austintown, Ohio, United States',
  'Austin, Minnesota, United States',
  'Hyderabad, Telangana, India',
];

/**
 * Greenhouse's "Location (City)": a place search, its results from a lookup elsewhere (a moment
 * later), in a menu that, like the board's other selects, opens on a press.
 */
function PlaceSearch() {
  const [open, setOpen] = useState(false);
  const search = async (term: string) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return PLACES.filter((place) => place.toLowerCase().startsWith(term.toLowerCase())).map(
      (place) => ({ value: place, label: place }),
    );
  };
  return (
    <div className="field-wrapper">
      <div className="select__container">
        <label
          id="candidate-location-label"
          htmlFor="candidate-location"
          className="label select__label"
        >
          Location (City)<span className="required">*</span>
        </label>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the page's own press handler, mimicked. */}
        <div className="select-shell" onMouseUp={() => setOpen(!open)}>
          <AsyncSelect
            inputId="candidate-location"
            instanceId="candidate-location"
            classNamePrefix="select"
            aria-labelledby="candidate-location-label"
            required
            loadOptions={search}
            menuIsOpen={open}
            onMenuClose={() => setOpen(false)}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * job-boards.greenhouse.io's form (Discord's, 8802354002): selects that open on a press, a phone
 * box that formats the number with a country search beside it, and the demographic survey, whose
 * self-ID questions have numeric IDs and race and ethnicity as one question.
 */
export function JobBoardsForm() {
  const [phone, setPhone] = useState('');
  const DONT = "I don't wish to answer";
  return (
    <form id="application-form" className="application--form">
      <div className="field-wrapper">
        <label id="phone-label" htmlFor="phone" className="label">
          Phone
        </label>
        <input
          id="phone"
          type="tel"
          aria-required="true"
          value={phone}
          // As intl-tel-input does: the number formatted as it's typed.
          onChange={(event) =>
            setPhone(event.target.value.replace(/^(\+\d) (\d{3}) ?(\d{3})(\d+)$/, '$1 $2-$3-$4'))
          }
        />
        <input
          id="iti-0__search-input"
          type="search"
          className="iti__search-input"
          placeholder="Search"
          role="combobox"
          aria-label="Search"
          aria-expanded="true"
          aria-controls="iti-0__country-listbox"
        />
      </div>
      <PlaceSearch />
      <Choice
        id="question_38296002002"
        label="Are you currently located in the US?"
        options={yesNo}
        required
        pressToOpen
      />
      <div id="demographic-section">
        <Choice
          id="4033064002"
          label="Gender"
          options={['Male', 'Female', DONT]}
          required
          pressToOpen
        />
        <Choice
          id="4033065002"
          label="Race and Ethnicity"
          options={[
            'American Indian or Alaska Native',
            DONT,
            'Asian',
            'Hispanic or Latino',
            'White',
          ]}
          required
          pressToOpen
        />
        <Choice
          id="4033066002"
          label="Veteran Status"
          options={['I am not a protected veteran', DONT]}
          required
          pressToOpen
        />
        <Choice
          id="4033067002"
          label="Disability Status"
          options={['Yes, I have a disability, or have had one in the past', DONT]}
          required
          pressToOpen
        />
        <Choice
          id="4033068002"
          label="Gender Identity (optional)"
          options={['Man', 'Woman', DONT]}
          pressToOpen
        />
      </div>
    </form>
  );
}

function Text({ id, label, required = false }: { id: string; label: string; required?: boolean }) {
  const [value, setValue] = useState('');
  return (
    <div className="field-wrapper">
      <label id={`${id}-label`} htmlFor={id} className="label">
        {label}
      </label>
      <input
        id={id}
        className="input input__single-line"
        aria-required={required}
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    </div>
  );
}

export function GreenhouseForm({ onResume }: { onResume?: (file: File | undefined) => void }) {
  const [hispanic, setHispanic] = useState('');
  return (
    <form id="application-form" className="application--form">
      <Text id="first_name" label="First Name" required />
      <Text id="last_name" label="Last Name" required />
      <Text id="email" label="Email" required />
      <Choice id="country" label="Country" options={['Canada +1', 'United States +1']} />
      <Text id="phone" label="Phone" />
      <div className="field-wrapper">
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: Greenhouse's own markup, copied as it is. */}
        {/* biome-ignore lint/a11y/useSemanticElements: Greenhouse's own markup, copied as it is. */}
        <div
          role="group"
          aria-labelledby="upload-label-resume"
          aria-required="true"
          className="file-upload"
        >
          <div id="upload-label-resume" className="label upload-label">
            Resume/CV<span className="required">*</span>
          </div>
          <label className="visually-hidden" htmlFor="resume">
            Attach
          </label>
          <input id="resume" type="file" onChange={(e) => onResume?.(e.target.files?.[0])} />
        </div>
      </div>
      <Text id="question_1" label="LinkedIn Profile" />
      <Choice
        id="question_2"
        label="Are you legally authorized to work in the United States?"
        options={yesNo}
        required
      />
      <Choice
        id="question_3"
        label="Will you now or in the future require sponsorship?"
        options={['No', 'Yes, H-1B']}
        required
      />
      <Choice
        id="question_4"
        label="Have you previously worked at Acme?"
        options={yesNo}
        required
      />
      <Text id="question_5" label="Why Acme?" required />
      <Choice
        id="question_6"
        label="How did you hear about us? Choose all that apply."
        options={['LinkedIn', 'Referral', 'Job board']}
        multi
        required
      />
      <Choice
        id="question_7"
        label="Which languages do you speak?"
        options={['English', 'Spanish']}
        multi
        chosen={['Spanish']}
      />
      <Choice id="gender" label="Gender" options={['Male', 'Female', DECLINE]} />
      <Choice
        id="hispanic_ethnicity"
        label="Are you Hispanic/Latino?"
        options={['Yes', 'No', DECLINE]}
        onPick={setHispanic}
      />
      {hispanic === 'No' ? (
        <Choice id="race" label="Please identify your race" options={['Asian', 'White', DECLINE]} />
      ) : null}
    </form>
  );
}
