import { AdminPage } from '@/components/admin/admin-page.tsx';
import {
  ADMIN_PAGE,
  AI_MODEL_PATH,
  CONSENT_PAGE_PATH,
  HOME_PAGE,
  pageAt,
} from '@/components/app-shell.tsx';
import { JobsArea } from '@/components/jobs/jobs-area.tsx';
import { tabAt } from '@/components/jobs/tabs.ts';
import { ProfilePage } from '@/components/profile/profile-page.tsx';
import { ResumesPage } from '@/components/resumes/resumes-page.tsx';
import { AiPage } from '@/components/settings/ai-page.tsx';
import { ConnectPage } from '@/components/settings/connect-page.tsx';
import { ConsentPage } from '@/components/settings/consent-page.tsx';
import { GetStarted } from '@/components/setup/get-started.tsx';
import type { Profile } from '@/lib/api/profile.ts';

export { forgetAnswers } from '@/components/setup/get-started.tsx';

/**
 * The signed-in app's page at an address: an assistant's consent first (#238), then the set-up
 * until it is done, then the app's own pages. In a script of its own (`lib/signed-in-code.ts`),
 * inside the frame `App.tsx` keeps (the header, Sign out, the loading states).
 */
export function SignedInPage({
  path,
  email,
  profile,
  settingUp,
  onSetUp,
  onSignedOut,
}: {
  path: string;
  email: string;
  profile: Profile;
  settingUp: boolean;
  onSetUp: () => void;
  onSignedOut: () => void;
}) {
  if (path === CONSENT_PAGE_PATH) return <ConsentPage email={email} onSignedOut={onSignedOut} />;
  if (settingUp) {
    return <GetStarted key={email} account={email} profile={profile} onDone={onSetUp} />;
  }
  const page = pageAt(path);
  if (page === HOME_PAGE) return <JobsArea path={tabAt(path).path} />;
  if (page.path === '/resumes') return <ResumesPage />;
  if (page.path === AI_MODEL_PATH) return <AiPage />;
  if (page.path === '/settings/connect') return <ConnectPage />;
  if (page === ADMIN_PAGE) return <AdminPage />;
  return <ProfilePage profile={profile} onSignedOut={onSignedOut} />;
}
