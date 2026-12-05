// Reset a forgotten password, one of two ways, each with the second factor:
//   email     a code (or the link) sent to the page's confirmed address,
//             through /api/email/reset (docs/email-verification.md)
//   telegram  a code sent to the linked Telegram chat, through
//             /api/auth/recover
// The email way is offered only when the site sends email, and comes first.

import '../app.js';
import '../visitor.js';
import { t as translate, onChange, getLocale } from '../../assets/i18n/i18n.js';
import { post } from '../api.js';
import { withBusy, toast, errorText } from '../ui.js';
import { normaliseSlugInput } from '../slug-check.js';
import { passkeysSupported, usePasskey, passkeyErrorCode } from '../passkeys.js';
import { humanCheck } from '../turnstile.js';
import { setEmailUi, showEmailResting, restOnQuotaError, takeHashToken } from '../email-ui.js';

const byId = (id) => document.getElementById(id);
let challenge = null;
let factor = 'totp';
// Turnstile on the first step (turnstile.js); the rest needs its challenge.
// Drawn when the Telegram way first shows (pickWay below).
let check = null;

byId('stepReset').querySelector('[data-factor="passkey"]').hidden = !passkeysSupported();

function show(id) {
  ['stepFind', 'stepNoTelegram', 'stepReset', 'stepEmailCode', 'stepEmailFinish'].forEach((stepId) => { byId(stepId).hidden = stepId !== id; });
  const heading = document.querySelector(`#${id} h1`);
  heading.tabIndex = -1;
  heading.focus();
}

byId('findForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(byId('findSubmit'), byId('findError'), async () => {
    const token = await check.token();
    let data;
    try {
      data = await post('/api/auth/recover', { action: 'start', slug: normaliseSlugInput(byId('slug').value), 'cf-turnstile-response': token });
    } finally {
      check.reset();
    }
    if (!data.telegram) {
      return show('stepNoTelegram');
    }
    challenge = data.challenge;
    show('stepReset');
  });
});

byId('telegramSend').addEventListener('click', () => {
  withBusy(byId('telegramSend'), byId('resetError'), async () => {
    await post('/api/auth/recover', { action: 'send', challenge });
    toast(translate('telegram.sent'));
    byId('telegramCode').focus();
  });
});

function pickFactor(name) {
  factor = name;
  document.querySelectorAll('#stepReset [data-factor]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.factor === name));
  });
  const input = byId('factorCode');
  input.value = '';
  // Six digits for the authenticator app; a backup code is longer.
  if (name === 'totp') {
    input.inputMode = 'numeric';
  } else {
    input.inputMode = 'text';
  }
  if (name === 'totp') {
    input.maxLength = 6;
  } else {
    input.maxLength = 16;
  }
  let labelKey;
  if (name === 'totp') {
    labelKey = 'field.code';
  } else {
    labelKey = 'field.backup-code';
  }
  byId('factorLabel').textContent = translate(labelKey);
  byId('factorField').hidden = name === 'passkey';
  byId('passkeyHint').hidden = name !== 'passkey';
}

// The passkey prompt comes up between the two calls. passkey-options checks
// the Telegram code first, so a wrong one is reported before the prompt.
async function passkeyResponse(telegramCode) {
  const { options } = await post('/api/auth/recover', { action: 'passkey-options', challenge, telegramCode });
  try {
    return await usePasskey(options);
  } catch (cause) {
    throw Object.assign(new Error('passkey'), { code: passkeyErrorCode(cause) });
  }
}
document.querySelectorAll('#stepReset [data-factor]').forEach((button) => button.addEventListener('click', () => pickFactor(button.dataset.factor)));
onChange(() => pickFactor(factor));

// The last step: the new password is checked here first (length and the
// repeat), then sent with the Telegram code and the second factor. An expired
// challenge sends the owner back to the first step.
byId('resetForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const errorMessage = byId('resetError');
  const newPassword = byId('newPassword').value;
  if ([...newPassword].length < 10) {
    errorMessage.textContent = translate('error.password_too_short');
    return;
  }
  if (newPassword !== byId('newPasswordConfirm').value) {
    errorMessage.textContent = translate('error.password_mismatch');
    return;
  }
  withBusy(byId('resetSubmit'), errorMessage, async () => {
    try {
      const telegramCode = byId('telegramCode').value;
      let proof;
      if (factor === 'passkey') {
        proof = { response: await passkeyResponse(telegramCode) };
      } else {
        proof = { code: byId('factorCode').value };
      }
      await post('/api/auth/recover', { action: 'finish', challenge, telegramCode, factor, ...proof, newPassword });
      window.location.replace('/edit');
    } catch (error) {
      if (error.code === 'challenge_expired') {
        show('stepFind');
        byId('findError').textContent = translate('error.challenge_expired');
      }
      throw error;
    }
  });
});

// ---------------------------------------------------------------------------
// The email way
// ---------------------------------------------------------------------------

setEmailUi({ t: translate, locale: getLocale, onLanguageChange: onChange });

let flow = null;
let emailFactor = 'totp';
let emailCheck = null;

// Email or Telegram on the first step. Each way has its own Turnstile widget,
// drawn the first time its form shows.
function pickWay(way) {
  document.querySelectorAll('#wayPicker [data-way]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.way === way));
  });
  byId('emailFindForm').hidden = way !== 'email';
  byId('findForm').hidden = way !== 'telegram';
  if (way === 'email' && emailCheck === null) {
    emailCheck = humanCheck(byId('emailHumanCheck'));
  }
  if (way === 'telegram' && check === null) {
    check = humanCheck(byId('humanCheck'));
  }
}
document.querySelectorAll('#wayPicker [data-way]').forEach((button) => button.addEventListener('click', () => pickWay(button.dataset.way)));

function startOver() {
  flow = null;
  show('stepFind');
}
document.querySelectorAll('[data-start-over]').forEach((button) => button.addEventListener('click', startOver));

// An expired or unknown flow goes back to the first step, with the email way
// picked and the reason under it.
function emailFlowEnded(error) {
  if (error.code === 'flow_expired' || error.code === 'email_link_expired' || error.code === 'email_link_other_browser') {
    show('stepFind');
    pickWay('email');
    byId('resetStartError').textContent = translate(`error.${error.code}`);
    return true;
  }
  return false;
}

byId('emailFindForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(byId('resetSend'), byId('resetStartError'), async () => {
    const token = await emailCheck.token();
    let answer;
    try {
      answer = await post('/api/email/reset', { action: 'send', identifier: byId('resetIdentifier').value, 'cf-turnstile-response': token });
    } catch (error) {
      if (restOnQuotaError(error, byId('resetSend'), byId('resetRestingNote'))) {
        return;
      }
      throw error;
    } finally {
      emailCheck.reset();
    }
    flow = answer.flow;
    byId('resetSentNote').textContent = translate('email.reset-sent');
    byId('resetCode').value = '';
    show('stepEmailCode');
    byId('resetCode').focus();
  });
});

// The second steps this page has: a backup code always, the authenticator
// app and a passkey when the page has them (and the browser, for a passkey).
function showEmailFinish(answer) {
  let factors = { totp: true, passkey: false };
  if (answer.factors) {
    factors = answer.factors;
  }
  const usable = { totp: factors.totp === true, passkey: false, backup: true };
  if (factors.passkey === true && passkeysSupported()) {
    usable.passkey = true;
  }
  document.querySelectorAll('#stepEmailFinish [data-email-factor]').forEach((button) => {
    button.hidden = !usable[button.dataset.emailFactor];
  });
  let first = 'backup';
  if (usable.totp) {
    first = 'totp';
  } else if (usable.passkey) {
    first = 'passkey';
  }
  pickEmailFactor(first);
  show('stepEmailFinish');
}

function pickEmailFactor(name) {
  emailFactor = name;
  document.querySelectorAll('#stepEmailFinish [data-email-factor]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.emailFactor === name));
  });
  const input = byId('emailFactorCode');
  input.value = '';
  if (name === 'totp') {
    input.inputMode = 'numeric';
    input.maxLength = 6;
  } else {
    input.inputMode = 'text';
    input.maxLength = 16;
  }
  let labelKey = 'field.backup-code';
  if (name === 'totp') {
    labelKey = 'field.code';
  }
  byId('emailFactorLabel').textContent = translate(labelKey);
  byId('emailFactorField').hidden = name === 'passkey';
  byId('emailPasskeyHint').hidden = name !== 'passkey';
}
document.querySelectorAll('#stepEmailFinish [data-email-factor]').forEach((button) => button.addEventListener('click', () => pickEmailFactor(button.dataset.emailFactor)));
onChange(() => pickEmailFactor(emailFactor));

byId('emailCodeForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(byId('resetCheck'), byId('resetCodeError'), async () => {
    const answer = await post('/api/email/reset', { action: 'check', flow, code: byId('resetCode').value });
    showEmailFinish(answer);
  });
});

// The last step: the new password is checked here first, then sent with the
// second factor. A passkey's prompt comes up between the two calls.
byId('emailFinishForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const errorMessage = byId('resetFinishError');
  const newPassword = byId('emailNewPassword').value;
  if ([...newPassword].length < 10) {
    errorMessage.textContent = translate('error.password_too_short');
    return;
  }
  if (newPassword !== byId('emailNewPasswordConfirm').value) {
    errorMessage.textContent = translate('error.password_mismatch');
    return;
  }
  withBusy(byId('resetFinish'), errorMessage, async () => {
    try {
      const body = { action: 'finish', flow, newPassword, factor: emailFactor };
      if (emailFactor === 'passkey') {
        const { options } = await post('/api/email/reset', { action: 'passkey-options', flow });
        try {
          body.factorResponse = await usePasskey(options);
        } catch (cause) {
          throw Object.assign(new Error('passkey'), { code: passkeyErrorCode(cause) });
        }
      } else {
        body.factorCode = byId('emailFactorCode').value;
      }
      await post('/api/email/reset', body);
      window.location.replace('/edit');
    } catch (error) {
      emailFlowEnded(error);
      throw error;
    }
  });
});

// Opened from the email's button (/reset#email=<token>): in the browser that
// asked for the email, it skips straight to the new password.
async function followResetLink(token) {
  show('stepFind');
  pickWay('email');
  try {
    const answer = await post('/api/email/reset', { action: 'link', link: token });
    flow = answer.flow;
    showEmailFinish(answer);
  } catch (error) {
    if (!emailFlowEnded(error)) {
      byId('resetStartError').textContent = errorText(error);
    }
  }
}

// Whether the site sends email decides whether the email way is offered.
async function startEmailWay() {
  const linkToken = takeHashToken('email');
  let state = null;
  try {
    state = await post('/api/email/reset', { action: 'status' });
  } catch {
    // No answer: the Telegram way alone, as before; a link still gets tried.
  }
  if (state !== null && state.available) {
    byId('wayPicker').hidden = false;
    showEmailResting(byId('resetSend'), byId('resetRestingNote'), state.emailQuota);
    pickWay('email');
  } else {
    pickWay('telegram');
  }
  if (linkToken !== null) {
    byId('wayPicker').hidden = false;
    await followResetLink(linkToken);
  }
}
startEmailWay();
