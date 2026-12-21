import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy } from '@/copy/index.ts';
import { type Role, useRoles } from '@/lib/api/roles.ts';
import { type Done, EDITOR_BOX, Group, useOpenAtFirstField } from './group.tsx';
import { RolesForm } from './roles-form.tsx';

/**
 * The target roles as a group (#33): the saved titles as tags, and Edit, which opens the set-up's
 * roles editor in place (`RolesForm`). On the Profile page's Job preferences, and (#548) on the
 * empty Matches tab's "Your deputy is looking for" card. `id` names the group (`${id}-title`).
 */
export function RolesGroup({
  id,
  title,
  say,
}: {
  id: string;
  title: string;
  say: (words: string) => void;
}) {
  const roles = useRoles();
  return (
    <Group
      id={id}
      title={title}
      say={say}
      // Edited once they are read (the editor starts from what is saved).
      editable={roles.data !== undefined}
      view={
        <QueryRegion
          query={roles}
          skeleton={{ kind: 'block', rows: 1 }}
          label={copy.setUp.roles.loading}
          error={
            <LoadFailed
              error={roles.error}
              message={copy.setUp.roles.loadFailed}
              retry={copy.setUp.roles.retry}
              onRetry={() => roles.refetch()}
            />
          }
        >
          {(saved) => <RoleTitles roles={saved} labelledBy={`${id}-title`} />}
        </QueryRegion>
      }
      editor={(done) => <RolesEditor saved={roles.data ?? []} {...done} />}
    />
  );
}

/** The saved titles, as tags (the prototype's `.tag`), or that none are added yet. */
function RoleTitles({ roles, labelledBy }: { roles: readonly Role[]; labelledBy: string }) {
  if (roles.length === 0) {
    return (
      <p className="m-0 text-[0.9375rem] text-muted-foreground">
        {copy.profilePage.preferences.roles.none}
      </p>
    );
  }
  return (
    <ul aria-labelledby={labelledBy} className="m-0 flex list-none flex-wrap gap-2 p-0">
      {roles.map((role) => (
        <li
          key={role.roleId}
          className="min-w-0 rounded-full border border-line bg-paper px-3 py-1.5 text-sm font-[650] wrap-anywhere text-ink"
        >
          {role.title}
        </li>
      ))}
    </ul>
  );
}

/** The roles editor in a group's form box, opening at its title field; Save and Cancel. */
function RolesEditor({ saved, labelledBy, onSaved, onCancel }: Done & { saved: Role[] }) {
  const text = copy.profilePage;
  const queries = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  useOpenAtFirstField(box);
  return (
    <div ref={box} className={EDITOR_BOX}>
      <RolesForm
        saved={saved}
        place={{
          labelledBy,
          submit: text.save,
          cancel: text.cancel,
          size: 'default',
          tooMany: text.preferences.roles.tooMany,
          changedElsewhere: text.preferences.roles.changedElsewhere,
        }}
        onSaved={onSaved}
        onCancel={() => {
          // A save that failed partway, or whose answer was lost, may have saved some of it: the
          // list is read again, so it shows what is saved (never claimed as Saved here).
          void queries.invalidateQueries({ queryKey: ['roles'] });
          onCancel();
        }}
      />
    </div>
  );
}
