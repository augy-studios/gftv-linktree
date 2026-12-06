// GET   /api/me/page   the signed-in owner's page, links and security summary
// PATCH /api/me/page   { displayName?, bio?, redirectUrl?, attending?, showAttended?, consMinimal? }
//
// redirectUrl turns the page into a redirect: visitors are sent on to that one
// address instead of seeing the links, which are kept for when it is turned
// off again with redirectUrl: "".
//
// attending is the whole list of cons the owner picked (ids from
// /api/public/furcons, up to MAX_ATTENDING); ids that are not a saved con are
// dropped. showAttended says whether the page also shows the ones that are
// over (migration 019). consMinimal is { coming?, attended? }: which rows show
// as flags only (migration 020).

import { route, guard, readJson, ok, fail } from '../_lib/http.js';
import { database, TABLES } from '../_lib/supabase.js';
import { cleanText, LIMITS } from '../_lib/validate.js';
import { limited, checkLinkUrl, noteRefusedLink, refusedForAttempts, addressRefusedInText, refusedForBan } from '../_lib/guards.js';
import { requireOwner } from '../_lib/session.js';
import { loadOwnerView } from '../_lib/owner-view.js';
import { furconsById, MAX_ATTENDING } from '../_lib/furcons.js';
import { missingSchema } from '../_lib/link-cap.js';

const FURCON_ID = /^[0-9]{4}-[a-z0-9]{10}(-[a-z0-9]{1,8})?$/;

function isFurconId(value) {
  if (typeof value !== 'string') {
    return false;
  }
  return FURCON_ID.test(value);
}

// Signs the owner in. A PATCH then applies the write rate limit and the ban
// check, checks each field it carries and saves them. Both methods answer
// the editor view.
export default route('me/page', async (request, response) => {
  if (guard(request, response, ['GET', 'PATCH'])) {
    return;
  }
  const owner = await requireOwner(request, response);
  if (!owner) {
    return;
  }

  if (request.method === 'PATCH') {
    const body = await readJson(request, response);
    if (!body) {
      return;
    }
    if (await limited(request, response, 'ownerWrite', [`page:${owner.page.id}`])) {
      return;
    }
    if (await refusedForBan(request, response, { pageId: owner.page.id })) {
      return;
    }
    const fields = {};
    if (body.displayName !== undefined) {
      fields.display_name = cleanText(body.displayName, LIMITS.displayName);
    }
    if (body.bio !== undefined) {
      fields.bio = cleanText(body.bio, LIMITS.bio, { multiline: true });
    }
    // An address typed into the name or bio follows the rules for links.
    if (fields.display_name !== undefined || fields.bio !== undefined) {
      const refused = await addressRefusedInText(fields.display_name, fields.bio);
      if (refused) {
        await noteRefusedLink(request, owner.page, refused.error, `https://${refused.host}/`);
        return fail(response, 400, 'text_address', { host: refused.host });
      }
    }
    if (body.redirectUrl !== undefined) {
      if (body.redirectUrl === null || String(body.redirectUrl).trim() === '') {
        fields.redirect_url = null;
      } else {
        if (await refusedForAttempts(request, response)) {
          return;
        }
        const urlCheck = await checkLinkUrl(body.redirectUrl);
        if (!urlCheck.ok) {
          await noteRefusedLink(request, owner.page, urlCheck.error, body.redirectUrl);
          return fail(response, 400, urlCheck.error);
        }
        fields.redirect_url = urlCheck.url;
      }
    }
    if (body.attending !== undefined) {
      if (!Array.isArray(body.attending) || !body.attending.every(isFurconId)) {
        return fail(response, 400, 'attending_invalid');
      }
      const wanted = [...new Set(body.attending)];
      if (wanted.length > MAX_ATTENDING) {
        return fail(response, 400, 'attending_too_many', { max: MAX_ATTENDING });
      }
      let found;
      try {
        found = await furconsById(wanted);
      } catch (cause) {
        if (missingSchema(cause)) {
          return fail(response, 503, 'furcons_unavailable');
        }
        throw cause;
      }
      const known = new Set(found.map((con) => con.id));
      fields.attending_furcons = wanted.filter((id) => known.has(id));
    }
    if (body.showAttended !== undefined) {
      fields.show_attended = body.showAttended === true;
    }
    if (body.consMinimal !== undefined) {
      const minimal = body.consMinimal;
      if (!minimal || typeof minimal !== 'object' || Array.isArray(minimal)) {
        return fail(response, 400, 'bad_request');
      }
      if (minimal.coming !== undefined) {
        fields.cons_minimal_coming = minimal.coming === true;
      }
      if (minimal.attended !== undefined) {
        fields.cons_minimal_attended = minimal.attended === true;
      }
    }
    if (Object.keys(fields).length > 0) {
      const { error } = await database().from(TABLES.pages).update(fields).eq('id', owner.page.id);
      // Only the furcon fields can be missing: migration 019 or 020 not run yet.
      if (missingSchema(error)) {
        if (fields.attending_furcons === undefined && fields.show_attended === undefined) {
          return fail(response, 503, 'cons_minimal_unavailable');
        }
        return fail(response, 503, 'furcons_unavailable');
      }
      if (error) {
        throw error;
      }
    }
  }

  ok(response, { page: await loadOwnerView(owner.page.id) });
});
