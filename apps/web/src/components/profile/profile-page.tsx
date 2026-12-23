import { useRef } from 'react';
import { TargetIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { useAssistantSaves } from '@/lib/api/saved-by.ts';
import { AboutYou } from './about-section.tsx';
import { ApplicationAnswers } from './answers-section.tsx';
import { DeleteAccount } from './delete-account.tsx';
import { HelpBlock } from './help-block.tsx';
import { ProfileSection } from './profile-section.tsx';
import { ResumeSection } from './resume-section.tsx';
import { RolesGroup } from './roles-group.tsx';
import { SearchSection } from './search-section.tsx';
import { SkillsSection } from './skills-section.tsx';
import { SponsorGroup } from './sponsor-group.tsx';
import { SummaryCard } from './summary-card.tsx';
import { useSectionAtHash } from './use-section-at-hash.ts';

/**
 * The Profile page (#33, #674, #856): what the deputy knows about the person, in a few lines
 * (`SummaryCard`), then the one thing it would help to know next (`HelpBlock`), then everything
 * saved, in closed sections (`ProfileSection`): each opens to its groups, and each group's Edit
 * opens its form in place. An address naming a section (`/profile#delete-account`) opens it.
 */
export function ProfilePage({
  profile,
  onSignedOut,
}: {
  profile: Profile;
  /** #535: after the account's deletion has started. */
  onSignedOut: () => void;
}) {
  const text = copy.profilePage;
  // "Name and headline saved.": said once a group's form closes (focus is back on its Edit).
  const { spoken, say } = useSaying();
  // #674: which saved things an assistant saved last, marked where they show.
  const marks = useAssistantSaves(text.source.anAssistant);
  const page = useRef<HTMLDivElement>(null);
  useSectionAtHash(page);
  return (
    <div
      ref={page}
      className="grid w-full max-w-[880px] grid-cols-[minmax(0,1fr)] content-start gap-6"
    >
      <PageIntro id="profile-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <SummaryCard profile={profile} />
      <HelpBlock profile={profile} say={say} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <AboutYou profile={profile} say={say} />
        <ResumeSection profile={profile} say={say} />
        <SkillsSection profile={profile} say={say} marks={marks} />
        <JobPreferences say={say} />
        <SearchSection profile={profile} say={say} assistant={marks.search} />
        <ApplicationAnswers say={say} />
        <DeleteAccount onSignedOut={onSignedOut} />
      </div>
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

/**
 * Job preferences (#33 piece 6a3): what the deputy looks for. Its Target roles group lists the
 * titles it searches for (`#preferences-roles`); Edit opens the set-up's roles editor in place
 * (`RolesGroup`). #615: then whether to show only employers known to sponsor (`SponsorGroup`).
 * How actively they are looking (#549's `SearchStatusGroup`) opens the Your search section (#674).
 */
function JobPreferences({ say }: { say: (words: string) => void }) {
  const text = copy.profilePage.preferences;
  const roles = useRoles().data;
  const [first] = roles ?? [];
  return (
    <ProfileSection
      id="preferences"
      icon={<TargetIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      state={
        roles &&
        (!first
          ? text.roles.noneState
          : roles.length === 1
            ? first.title
            : fill(text.roles.moreState, { title: first.title, more: String(roles.length - 1) }))
      }
    >
      <RolesGroup id="preferences-roles" title={text.roles.title} say={say} />
      <SponsorGroup say={say} />
    </ProfileSection>
  );
}
