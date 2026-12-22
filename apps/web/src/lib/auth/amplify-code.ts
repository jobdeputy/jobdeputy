/**
 * What the site uses of Amplify, loaded as one file (`lib/auth/amplify.ts`). One, because Safari
 * never asks again for a file that failed inside another: with several, a dropped connection would
 * leave signing in broken until the page is loaded again.
 */
import 'aws-amplify/auth/enable-oauth-listener';

export { Amplify } from 'aws-amplify';
export { fetchAuthSession, getCurrentUser, signInWithRedirect, signOut } from 'aws-amplify/auth';
export { Hub } from 'aws-amplify/utils';
