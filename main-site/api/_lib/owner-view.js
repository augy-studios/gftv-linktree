// The owner's editor view of their page, assembled from a handful of reads.

import { database, TABLES } from './supabase.js';
import { listPasskeys } from './webauthn.js';
import { backupCodesLeft } from './factors.js';
import { telegramConfigured } from './telegram.js';
import { linkCapFor, latestCapRequest, linksUsed } from './link-cap.js';
import { ownerRenameState } from './slug-changes.js';
import { ownerPage, ownerLinkCap, ownerCapRequest } from './serialize.js';
import { furconsById } from './furcons.js';
import { missingSchema } from './link-cap.js';

const PAGE_COLUMNS = 'id, slug, display_name, bio, avatar_path, totp_secret, telegram_chat_id, telegram_username, created_at, redirect_url, last_sign_in_at, needs_review, reviewed_at, quarantined_at, team_verified_at, team_role';
// From migration 019. Until it is run, the editor loads without them.
const FURCON_COLUMNS = 'attending_furcons, show_attended';

async function readPage(pageId) {
  const first = await database().from(TABLES.pages).select(`${PAGE_COLUMNS}, ${FURCON_COLUMNS}`).eq('id', pageId).single();
  if (!missingSchema(first.error)) {
    return first;
  }
  return database().from(TABLES.pages).select(PAGE_COLUMNS).eq('id', pageId).single();
}

// The cons the page picked; none while the furcon table is missing (019).
async function pickedCons(page) {
  try {
    return await furconsById(page.attending_furcons);
  } catch (cause) {
    if (missingSchema(cause)) {
      return [];
    }
    throw cause;
  }
}

const LINK_COLUMNS = 'id, title, url, icon, order_index, is_active, click_count, removed_at, removed_reason';

// Reads the page, its links, passkeys, backup codes, link limit and rename
// state all at once, and builds the owner's view from them (serialize.js).
export async function loadOwnerView(pageId) {
  const [{ data: page, error: pageError }, { data: links, error }, passkeys, codesLeft, cap, capRequest, rename] = await Promise.all([
    readPage(pageId),
    database().from(TABLES.links).select(LINK_COLUMNS).eq('page_id', pageId),
    listPasskeys('owner', pageId),
    backupCodesLeft(pageId),
    linkCapFor(pageId),
    latestCapRequest(pageId),
    ownerRenameState(pageId),
  ]);
  if (pageError) {
    throw pageError;
  }
  if (error) {
    throw error;
  }
  const cons = await pickedCons(page);
  return ownerPage(
    page,
    links,
    { passkeys, backupCodesLeft: codesLeft, telegramReady: telegramConfigured() },
    { linkCap: ownerLinkCap(cap, linksUsed(links)), capRequest: ownerCapRequest(capRequest), rename, cons },
  );
}
