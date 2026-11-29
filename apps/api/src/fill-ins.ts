import { VersionConflictError } from '@jobdeputy/db';
import {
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
  deps: Pick<ProfileDeps, 'profiles' | 'applicants' | 'voluntary' | 'audit'>,
): Promise<HttpResponse> {
  const sent = FILL_IN_FIELDS.filter((field) => valueAt(input, field) !== undefined);
  const saved = new Set<FillInField>();

  // The profile: only once one is saved (it needs a name the form doesn't give it here).
  const profileFields = sent.filter(
    (field) => field === 'preferredName' || field.startsWith('links.'),
  );
  if (profileFields.length > 0) {
    await retried(async () => {
      const profile = await deps.profiles.get(userId);
      if (!profile) return;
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
      await deps.profiles.save(
        userId,
        { ...fields, links } as Parameters<ProfileDeps['profiles']['save']>[1],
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
    });
  }

  // The application answers: created when none are saved yet.
  const applicantFields = sent.filter(
    (field): field is 'pronouns' | 'willingToRelocate' | 'over18' =>
      field === 'pronouns' || field === 'willingToRelocate' || field === 'over18',
  );
  if (applicantFields.length > 0) {
    await retried(async () => {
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
    });
  }

  // Self-ID: only while the person never saved theirs (their own choice, even "decline", stays).
  const voluntaryFields = sent.filter((field) => field.startsWith('voluntary.'));
  if (voluntaryFields.length > 0 && input.voluntary) {
    const chosen = input.voluntary;
    await retried(async () => {
      const current = await deps.voluntary.get(userId);
      if (current.version !== 0) return;
      const given = Object.fromEntries(
        Object.entries(chosen).filter(([, value]) => value !== undefined),
      ) as Partial<VoluntaryAnswers>;
      const answers: VoluntaryAnswers = { ...DECLINED_VOLUNTARY, ...given };
      await deps.voluntary.save(
        userId,
        answers,
        0,
        // Never with which answers, nor their values (decision 0019).
        deps.audit(
          'voluntary.filled_in',
          { type: 'voluntary', id: 'VOLUNTARY' },
          'Self-identification saved from a form',
          { version: 1 },
        ),
      );
      for (const field of voluntaryFields) saved.add(field);
    });
  }

  const result: FillInsResult = {
    saved: sent.filter((field) => saved.has(field)),
    kept: sent.filter((field) => !saved.has(field)),
  };
  return json(200, result);
}
