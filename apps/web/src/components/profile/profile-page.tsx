import { useRef } from 'react';
import { ClipboardIcon, PersonIcon, TargetIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { copy } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useAssistantSaves } from '@/lib/api/saved-by.ts';
import { followLink } from '@/lib/router.ts';
import { AboutYou } from './about-section.tsx';
import { ApplicationAnswers } from './answers-section.tsx';
import { OnThisPage, ProfileOverview } from './profile-overview.tsx';
import { ProfileSection } from './profile-section.tsx';
import { ResumeSection } from './resume-section.tsx';
import { RolesGroup } from './roles-group.tsx';
import { SearchSection } from './search-section.tsx';
import { SkillsSection } from './skills-section.tsx';
import { SponsorGroup } from './sponsor-group.tsx';
import { useSectionAtHash } from './use-section-at-hash.ts';

/** #1241: Delete account is in Settings now. */
const DELETE_ACCOUNT = '/settings#delete-account';

/**
 * The Profile page (#33, #674, #1241): a top card (`ProfileOverview`) with how complete the
 * profile is and each missing detail, one click from the form that fills it in; then three
 * sections, each with one purpose (what they look for, about them, the answers forms ask), with
 * "On this page" beside them. Each group's Edit opens its form in place, and an address naming a
 * section or group (`/profile#about-contact`) brings it into view with the focus.
 */
export function ProfilePage({ profile }: { profile: Profile }) {
  const text = copy.profilePage;
  const parts = text.parts;
  // "Name and headline saved.": said once a group's form closes (focus is back on its Edit).
  const { spoken, say } = useSaying();
  // #674: which saved things an assistant saved last, marked where they show.
  const marks = useAssistantSaves(text.source.anAssistant);
  const page = useRef<HTMLDivElement>(null);
  useSectionAtHash(page);
  return (
    <div
      ref={page}
      className="grid w-full max-w-[1180px] grid-cols-[minmax(0,1fr)] content-start gap-6"
    >
      <PageIntro id="profile-title" title={text.title} intro={text.intro} compact />
      <ProfileOverview profile={profile} say={say} />
      {/* The prototype's: "On this page" starts under the card, beside the sections. */}
      {/* Shown wherever the page itself has room (not the window), the side menu open or closed. */}
      <div className="@container">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 @[700px]:grid-cols-[minmax(0,1fr)_208px]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
            {/* #1241: three sections, each with one purpose. The one-question helper is now the
                top card's Details to add, which opens each missing detail's form. */}
            <ProfileSection
              id="looking"
              icon={<TargetIcon className="size-[22px]" />}
              title={parts.looking.title}
              line={parts.looking.line}
            >
              <RolesGroup id="preferences-roles" title={text.preferences.roles.title} say={say} />
              <SearchSection profile={profile} say={say} assistant={marks.search} bare />
              <ApplicationAnswers say={say} bare pick={(id) => id === 'answers-pay'} />
            </ProfileSection>
            <ProfileSection
              id="about"
              icon={<PersonIcon className="size-[22px]" />}
              title={parts.about.title}
              line={parts.about.line}
            >
              <AboutYou profile={profile} say={say} bare />
              <ResumeSection profile={profile} say={say} bare />
              <SkillsSection profile={profile} say={say} marks={marks} bare />
            </ProfileSection>
            <ProfileSection
              id="answers"
              icon={<ClipboardIcon className="size-[22px]" />}
              title={text.answers.title}
              line={text.answers.line}
            >
              <ApplicationAnswers
                say={say}
                bare
                pick={(id) => id.startsWith('answers-work') && id !== 'answers-questions'}
              />
              {/* Only employers known to sponsor: beside the visa answers it follows. */}
              <SponsorGroup say={say} />
              <ApplicationAnswers
                say={say}
                bare
                pick={(id) => !id.startsWith('answers-work') && id !== 'answers-pay'}
              />
            </ProfileSection>
            <p className="m-0 text-sm text-muted-foreground">
              <a
                href={DELETE_ACCOUNT}
                onClick={(event) => followLink(event, DELETE_ACCOUNT)}
                className="underline underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
              >
                {parts.deleteInSettings}
              </a>
            </p>
          </div>
          <div className="hidden @[700px]:block">
            <OnThisPage />
          </div>
        </div>
      </div>
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}
