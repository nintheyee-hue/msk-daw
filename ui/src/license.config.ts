// Infinite Audios licensing: where the activation Edge Functions live. They sit on the same
// Supabase project as the accounts (auth.config.ts), at /functions/v1/<name>. Nothing secret lives
// here — the functions hold the service key themselves, in Supabase's function secrets.
import { SUPABASE_URL } from './auth.config';

/** Base URL of our Edge Functions (activate / entitlement / deactivate). */
export const FUNCTIONS_URL: string = SUPABASE_URL ? SUPABASE_URL.replace(/\/$/, '') + '/functions/v1' : '';

/** How many days the studio keeps opening offline on a licence that last checked out good. Matches
 *  the account's offline grace so a beat never waits for the internet. */
export const LICENSE_OFFLINE_DAYS = 30;

/** How often the running app re-checks the licence online (revocations and a freed device seat take
 *  effect within this long). */
export const LICENSE_RECHECK_MS = 6 * 60 * 60 * 1000;
