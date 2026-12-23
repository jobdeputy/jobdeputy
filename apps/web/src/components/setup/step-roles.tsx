import { MAX_ROLES } from '@jobdeputy/shared/profile';
import type { ReactNode } from 'react';
import {
  type GivenRoles,
  RolesForm,
  type RolesFormPlace,
} from '@/components/profile/roles-form.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { LoadFailed, StepIntro } from './parts.tsx';

const MAX = String(MAX_ROLES);

/** Its buttons, Continue and Back, and its words for them. */
const PLACE: RolesFormPlace = {
  labelledBy: 'set-up-title',
  submit: copy.setUp.continue,
  cancel: copy.setUp.back,
  size: 'lg',
  tooMany: copy.setUp.roles.tooMany,
  changedElsewhere: copy.setUp.roles.changedElsewhere,
};

/**
 * The job titles the deputy searches for (#33), up to the API's 10, read then edited. A title is
 * typed (with suggestions) and added, or picked from the chips; each chosen title is a checked
 * chip. In the set-up (`flow`, #852) the screen's other questions sit in the same form
 * (`children`), and its button hands the titles on (`onChosen`); else Continue saves the list as
 * target roles (`/me/roles`): the roles dropped are removed, then the new ones added
 * (`profile/roles-form.tsx`, shared with the Profile page).
 */
export function StepRoles({
  onSaved,
  onChosen,
  onBack,
  flow,
  suggested,
  start,
  given,
  onTitles,
  saving,
  children,
}: {
  onSaved: () => void;
  /** Trial (the set-up): the titles, checked here, handed on to be saved behind. */
  onChosen?: (titles: string[], seen: string[]) => void;
  onBack: () => void;
  /** #408: in the set-up, whose screen has its own title and button. */
  flow?: Pick<RolesFormPlace, 'labelledBy' | 'submit' | 'listFirst'> | undefined;
  /** #547: the résumé's recent job titles, offered in place of the examples. */
  suggested?: string[];
  /** #694: the titles given on this screen before, which may still be saving. */
  given?: GivenRoles | undefined;
  /** #852: chosen from the start while none is saved: the résumé's, or those kept in this tab. */
  start?: string[] | undefined;
  onTitles?: (titles: string[], seen: string[]) => void;
  saving?: boolean;
  children?: ReactNode;
}) {
  const text = copy.setUp.roles;
  const roles = useRoles();
  return (
    <>
      {!flow && (
        <StepIntro
          eyebrow={text.eyebrow}
          title={text.title}
          intro={fill(text.intro, { max: MAX })}
        />
      )}
      <QueryRegion
        query={roles}
        skeleton={{ kind: 'block', rows: 3 }}
        label={text.loading}
        error={
          <LoadFailed
            error={roles.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={() => roles.refetch()}
          />
        }
      >
        {(saved) => {
          const opened =
            given ??
            (saved.length === 0 && start?.length ? { titles: start, seen: [] } : undefined);
          return (
            <RolesForm
              saved={saved}
              place={flow ? { ...PLACE, ...flow, size: 'default', flow: true } : PLACE}
              onSaved={onSaved}
              {...(onChosen ? { onChosen } : {})}
              {...(suggested ? { suggested } : {})}
              {...(opened ? { given: opened } : {})}
              {...(onTitles ? { onTitles } : {})}
              {...(saving ? { saving } : {})}
              onCancel={onBack}
            >
              {children}
            </RolesForm>
          );
        }}
      </QueryRegion>
    </>
  );
}
