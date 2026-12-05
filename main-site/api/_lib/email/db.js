// The Supabase client the email files use: OneLink's own server-side client
// (api/_lib/supabase.js), with the service role key. Its useTestClient
// swaps in the tests' stand-in for every route at once.

export { database, useTestClient } from '../supabase.js';
