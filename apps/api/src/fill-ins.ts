import { VersionConflictError } from '@jobdeputy/db';
import {
  createLogger,
  DECLINED_VOLUNTARY,
  FILL_IN_FIELDS,
  type FillInField,
  type FillIns,
  type FillInsResult,
  type HttpResponse,
  json,
  type VoluntaryAnswers,
  valueAt,
} from '@jobdeputy/shared';
import type { ProfileDeps } from './profile.js';

const logger = createLogger('api-fill-ins');

/** Tries of each part over a save made meanwhile (another tab, the web app). */
const TRIES = 3;

/** A stored item's own fields, without its keys and bookkeeping. */
function fieldsOf<T extends object>(item: T): Record<string, unknown> {
  const {
    userId: _u,
    sk: _s,
    type: _t,
    version: _v,
    createdAt: _c,
    updatedAt: _d,
    schemaVersion: _sv,
    ...fields
  } = item as Record<string, unknown>;
  return fields;
}

const empty = (value: unknown) => value === undefined || value === null || value === '';

/** Runs `attempt` again over a save made meanwhile, at most `TRIES` times. */
async function retried<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof VersionConflictError) || tries >= TRIES) throw error;
    }
  }
}

/**
 * #118: `POST /me/profile/fill-ins`, details the person typed on a form, saved only where their
 * profile has none (each read again as it is saved: never over a value saved meanwhile). Audited
 * by which details, never their values; self-ID only as "self-ID", and only while never saved.
 */
export async function fillIn(
  userId: string,
  input: FillIns,
  deps: Pick<ProfileDeps, 'profiles' | 'applicants' | 'voluntary' | 'audit' | 'cell'> & {
    /** The account's email now (a profile save refreshes it, as the web app's does). */
    email: () => Promise<string | undefined>;
  },
): Promise<HttpResponse> {
  const sent = FILL_IN_FIELDS.filter((field) => valueAt(input, field) !== undefined);
  const saved = new Set<FillInField>();
  const needsProfile = new Set<FillInField>();
  const failed = new Set<FillInField>();
  /** One part at a time: a part that fails is said as such, never the others' saves undone. */
  async function part(
    name: 'profile' | 'applicant' | 'voluntary',
    fields: readonly FillInField[],
    run: () => Promise<void>,
  ) {
    if (fields.length === 0) return;
    try {
      await run();
    } catch (error) {
      // Said in the answer, and logged (never a value), so an alarm can see it (#117). Self-ID's
      // errors by their name only: a message there could quote an answer (0019).
      const thrown = error instanceof Error ? error : new Error(String(error));
      logger.warn('Fill-in part failed', {
        part: name,
        error: thrown.name,
        ...(name === 'voluntary' ? {} : { message: thrown.message }),
      });
      for (const field of fields) if (!saved.has(field)) failed.add(field);
    }
  }

  // The profile: only once one is saved (it needs a name the form doesn't give it here).
  const profileFields = sent.filter(
    (field) => field === 'preferredName' || field.startsWith('links.'),
  );
  await part('profile', profileFields, () =>
    retried(async () => {
      const profile = await deps.profiles.get(userId);
      if (!profile) {
        for (const field of profileFields) needsProfile.add(field);
        return;
      }
      const fields = fieldsOf(profile);
      const links = { ...((fields.links as Record<string, unknown> | undefined) ?? { other: [] }) };
      const now: FillInField[] = [];
      for (const field of profileFields) {
        if (field === 'preferredName') {
          if (empty(fields.preferredName)) {
            fields.preferredName = input.preferredName;
            now.push(field);
          }
        } else {
          const key = field.slice('links.'.length);
          if (empty(links[key])) {
            links[key] = valueAt(input, field);
            now.push(field);
          }
        }
      }
      if (now.length === 0) return;
      const email = await deps.email();
      await deps.profiles.save(
        userId,
        {
          ...fields,
          links,
          ...(email ? { email } : {}),
          homeCell: deps.cell,
        } as Parameters<ProfileDeps['profiles']['save']>[1],
        profile.version,
        deps.audit(
          'profile.filled_in',
          { type: 'profile', id: 'PROFILE' },
          'Details saved from a form',
          {
            version: profile.version + 1,
            fields: now.join(','),
          },
        ),
      );
      for (const field of now) saved.add(field);
    }),
  );

  // The application answers: created when none are saved yet.
  const applicantFields = sent.filter(
    (field): field is 'pronouns' | 'willingToRelocate' | 'over18' =>
      field === 'pronouns' || field === 'willingToRelocate' || field === 'over18',
  );
  await part('applicant', applicantFields, () =>
    retried(async () => {
      const applicant = await deps.applicants.get(userId);
      const fields: Record<string, unknown> = applicant
        ? fieldsOf(applicant)
        : { workAuthorization: [], workSetups: [] };
      const now = applicantFields.filter((field) => empty(fields[field]));
      if (now.length === 0) return;
      for (const field of now) fields[field] = input[field];
      const version = applicant?.version ?? 0;
      await deps.applicants.save(
        userId,
        fields as Parameters<ProfileDeps['applicants']['save']>[1],
        version,
        deps.audit(
          'applicant.filled_in',
          { type: 'applicant', id: 'APPLICANT' },
          'Application answers saved from a form',
          { version: version + 1, fields: now.join(',') },
        ),
      );
      for (const field of now) saved.add(field);
    }),
  );

  // Self-ID: only while the person never saved theirs (their own choice, even "decline", stays).
  // A "decline" is never saved as the person's answer (it would close self-ID to later forms).
  const chosen = Object.fromEntries(
    Object.entries(input.voluntary ?? {}).filter(
      ([, value]) => value !== undefined && value !== 'decline',
    ),
  ) as Partial<VoluntaryAnswers>;
  const voluntaryFields = sent.filter(
    (field) => field.startsWith('voluntary.') && field.slice('voluntary.'.length) in chosen,
  );
  let unreadableSeen = false;
  await part('voluntary', voluntaryFields, () =>
    retried(async () => {
      // Only whether one was saved, and by whom: nothing is decrypted to know.
      const { version, fromForm } = await deps.voluntary.state(userId);
      let answers: VoluntaryAnswers;
      let now: FillInField[];
      if (version === 0) {
        answers = { ...DECLINED_VOLUNTARY, ...chosen };
        now = voluntaryFields;
      } else if (fromForm) {
        // Made from forms only: an answer still `decline` was never the person's choice here.
        const current = await deps.voluntary.get(userId);
        const { version: _v, unreadable = [], fromForm: _f, ...stored } = current;
        // An answer that can't be read back is never re-saved (it would be saved as decline):
        // the whole part waits, said as failed.
        if (unreadable.length > 0) {
          unreadableSeen = true;
          return;
        }
        now = voluntaryFields.filter(
          (field) =>
            stored[field.slice('voluntary.'.length) as keyof VoluntaryAnswers] === 'decline',
        );
        if (now.length === 0) return;
        const open = Object.fromEntries(
          now.map((field) => {
            const key = field.slice('voluntary.'.length) as keyof VoluntaryAnswers;
            return [key, chosen[key]];
          }),
        );
        answers = { ...stored, ...open } as VoluntaryAnswers;
      } else return;
      await deps.voluntary.save(
        userId,
        answers,
        version,
        // Never with which answers, nor their values (decision 0019).
        deps.audit(
          'voluntary.filled_in',
          { type: 'voluntary', id: 'VOLUNTARY' },
          'Self-identification saved from a form',
          { version: version + 1 },
        ),
        true,
      );
      for (const field of now) saved.add(field);
    }),
  );

  if (unreadableSeen) {
    // Once per request (never once per try).
    logger.warn('Fill-in part failed', { part: 'voluntary', error: 'Unreadable' });
    // Kept as they are: a retry can't read them back either (never `failed`, which invites one).
  }

  const result: FillInsResult = {
    saved: sent.filter((field) => saved.has(field)),
    kept: sent.filter(
      (field) => !saved.has(field) && !needsProfile.has(field) && !failed.has(field),
    ),
    needsProfile: sent.filter((field) => needsProfile.has(field)),
    failed: sent.filter((field) => failed.has(field)),
  };
  return json(200, result);
}
