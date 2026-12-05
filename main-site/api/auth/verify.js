// POST /api/auth/verify { challenge, method, code?, response? }
//
// The second step of signing in. method is one of:
//
//   totp             { code }       the authenticator app
//   backup           { code }       a one-time backup code, spent on use
//   passkey-options  -> { options }
//   passkey          { response }
//   telegram-send                   DM a six digit code to the linked chat
//   telegram         { code }
//   email-send                      email a code and a link to the page's
//                                   confirmed address (docs/email-verification.md)
//   email            { code }       the code from that email
//   email-link       { link }       the email's link, sent back by /login#email=
//                                   in the browser that asked for it; it names
//                                   its own challenge, so none is sent
//
// The challenge row is the authorisation to be here. Five wrong answers
// spend it, and the owner starts again from the password.

import { route, guard, readJson, ok, fail } from '../_lib/http.js';
import { database, TABLES } from '../_lib/supabase.js';
import { sha256 } from '../_lib/crypto.js';
import { limited, audit } from '../_lib/guards.js';
import { authenticationOptions, finishAuthentication } from '../_lib/webauthn.js';
import { telegramConfigured } from '../_lib/telegram.js';
import { ownerTotpOk, spendBackupCode, sendTelegramCode, telegramCodeOk, backupCodesLeft } from '../_lib/factors.js';
import { findChallenge, failChallengeAttempt, deleteChallenge, createOwnerSession, CHALLENGE_ATTEMPTS } from '../_lib/session.js';
import { host } from '../_lib/email/host.js';
import { sendSignInEmail, signInCodeRight, signInWithLink } from '../_lib/email/sign-in.js';

// The emailed sign-in link. The email was sent for one login challenge (its
// id is the flow); the link works only while that challenge is still open,
// and spends it. sign-in.js signs the browser in and writes the audit line.
async function emailLink(request, response, body) {
  return signInWithLink(request, response, body.link, {
    flowStillLive: async (account, flowHash) => {
      const { data, error } = await database()
        .from(TABLES.challenges)
        .select('id, expires_at, attempts')
        .eq('realm', 'owner')
        .eq('purpose', 'login')
        .eq('subject_id', account.id)
        .maybeSingle();
      if (error) {
        throw error;
      }
      if (!data || sha256(data.id) !== flowHash || new Date(data.expires_at).getTime() <= Date.now() || data.attempts >= CHALLENGE_ATTEMPTS) {
        return false;
      }
      await deleteChallenge(data);
      return true;
    },
  });
}

// Rate limit by challenge, find the login challenge and its live page, then
// check the chosen second factor. A pass spends the challenge and signs in; a
// miss counts against it.
export default route('auth/verify', async (request, response) => {
  if (guard(request, response, ['POST'])) {
    return;
  }
  const body = await readJson(request, response);
  if (!body) {
    return;
  }
  // Before the challenge's own limit: the link carries no challenge, and
  // signInWithLink counts its tries by link.
  if (body.method === 'email-link') {
    return emailLink(request, response, body);
  }
  let challengeToken = body.challenge;
  if (challengeToken === null || challengeToken === undefined) {
    challengeToken = '';
  }
  const subject = `challenge:${sha256(String(challengeToken))}`;
  if (await limited(request, response, 'secondFactor', [subject])) {
    return;
  }

  const challenge = await findChallenge(body.challenge, 'owner', 'login');
  if (!challenge) {
    return fail(response, 401, 'challenge_expired');
  }

  const { data: page, error } = await database()
    .from(TABLES.pages)
    .select('id, slug, status, totp_secret, telegram_chat_id')
    .eq('id', challenge.subject_id)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!page || page.status !== 'active') {
    await deleteChallenge(challenge);
    return fail(response, 401, 'challenge_expired');
  }

  let passed = false;
  switch (body.method) {
    case 'totp':
      passed = ownerTotpOk(page, body.code);
      break;

    case 'backup':
      passed = await spendBackupCode(page.id, body.code);
      break;

    case 'passkey-options': {
      const options = await authenticationOptions('owner', page.id);
      if (!options) {
        return fail(response, 400, 'no_passkeys');
      }
      return ok(response, { options });
    }

    case 'passkey':
      passed = await finishAuthentication('owner', page.id, body.response);
      break;

    case 'telegram-send':
      if (!page.telegram_chat_id || !telegramConfigured()) {
        return fail(response, 400, 'telegram_not_linked');
      }
      if (await limited(request, response, 'telegramSend', [`page:${page.id}`])) {
        return;
      }
      await sendTelegramCode(challenge, page, 'sign-in');
      return ok(response, { sent: true });

    case 'telegram':
      passed = await telegramCodeOk(challenge, body.code);
      break;

    case 'email-send': {
      const account = await host.loadAccount(page.id);
      if (!account) {
        await deleteChallenge(challenge);
        return fail(response, 401, 'challenge_expired');
      }
      return sendSignInEmail(request, response, { account, flow: challenge.id });
    }

    case 'email': {
      const account = await host.loadAccount(page.id);
      if (account) {
        passed = await signInCodeRight({ account, flow: challenge.id, typed: body.code });
      }
      break;
    }

    default:
      return fail(response, 400, 'bad_request');
  }

  if (!passed) {
    await failChallengeAttempt(challenge);
    await audit(request, { action: 'login.failed', actorType: 'visitor', pageId: page.id, details: { step: body.method } });
    return fail(response, 401, 'code_wrong');
  }

  await deleteChallenge(challenge);
  await createOwnerSession(response, page.id);
  await audit(request, { action: 'login.ok', actorType: 'owner', actorId: page.id, pageId: page.id, details: { method: body.method } });
  ok(response, { slug: page.slug, backupCodesLeft: await backupCodesLeft(page.id) });
});
