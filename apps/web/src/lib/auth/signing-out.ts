/**
 * Sign-outs under way in this page. The page is never loaded again by itself until they end: one
 * cut off could leave the person signed in.
 */
let underWay = 0;

/** Whether a sign-out is under way. */
export function isSigningOut(): boolean {
  return underWay > 0;
}

/** Runs a sign-out, from its first step to its end. */
export async function runSignOut(signOut: () => Promise<void>): Promise<void> {
  underWay += 1;
  try {
    await signOut();
  } finally {
    underWay -= 1;
  }
}
