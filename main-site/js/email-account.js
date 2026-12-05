// The Email box on the account page: confirm the account's address, stop
// email codes, and (where the project had no email form) add or change the
// address. Talks to /api/email/address. Expects the markup in the spec
// ("Account page") and runs once:
//
//   import { startEmailBox } from './email-account.js';
//   startEmailBox();
//
// The link in the confirming email lands on /edit?emailConfirm=<token> (OneLink's
// account page is the editor). Opened while signed out, the page sends the
// reader to sign in and back.
//
// OneLink: "Remove email address" (emailClear) takes the address off the
// page altogether, where the page can set one (canSetEmail); "Stop email
// codes" (emailRemove), which keeps the address, is offered only where it
// cannot.

import { emailApi, emailT, emailErrorText, withButton, showEmailResting, restOnQuotaError, takeQueryToken } from './email-ui.js';

const byId = (id) => document.getElementById(id);

// CHANGE if the project's sign-in page takes its "come back to" address
// another way. OneLink's /login goes on to next when it is this link.
const signInUrl = (next) => `/login?next=${encodeURIComponent(next)}`;

let status = null;
let pending = null; // "add", "remove", "clear" or "set" while the form is open
let codeSent = false;

function render() {
  if (!status || !status.available) {
    byId('emailBox').hidden = true;
    return;
  }
  byId('emailBox').hidden = false;
  let state = emailT('email.state-missing');
  if (status.address && status.confirmed) {
    state = emailT('email.state-confirmed', { address: status.address });
  } else if (status.address) {
    state = emailT('email.state-none', { address: status.address });
  }
  byId('emailState').textContent = state;
  let busy = false;
  if (codeSent || pending !== null) {
    busy = true;
  }
  let addHidden = false;
  if (status.confirmed || !status.address || busy) {
    addHidden = true;
  }
  byId('emailAdd').hidden = addHidden;
  let quota = status;
  if (addHidden) {
    quota = null;
  }
  showEmailResting(byId('emailAdd'), byId('emailRestingNote'), quota);
  byId('emailRemove').hidden = true;
  if (status.confirmed && !busy && !status.canSetEmail) {
    byId('emailRemove').hidden = false;
  }
  byId('emailClear').hidden = true;
  if (status.canSetEmail && status.address && !busy) {
    byId('emailClear').hidden = false;
  }
  byId('emailAddAddress').hidden = true;
  byId('emailChange').hidden = true;
  if (status.canSetEmail && !busy) {
    if (status.address) {
      byId('emailChange').hidden = false;
    } else {
      byId('emailAddAddress').hidden = false;
    }
  }
  byId('emailPasswordForm').hidden = pending === null;
  byId('emailNewField').hidden = pending !== 'set';
  byId('emailNew').required = pending === 'set';
  byId('emailPasswordField').hidden = status.asksPassword === false;
  byId('emailPassword').required = status.asksPassword !== false;
  byId('emailCodeForm').hidden = !codeSent;
  if (codeSent) {
    byId('emailSentNote').textContent = emailT('email.sent-to', { address: status.address });
  }
}

function announce(text) {
  byId('emailNotice').textContent = text;
}

function closeForm() {
  pending = null;
  byId('emailPassword').value = '';
  byId('emailNew').value = '';
}

// "Email sent", then the code form; the quota greys Confirm my email out.
function afterSend(error) {
  if (!error) {
    codeSent = true;
    announce(emailT('email.sent'));
    return;
  }
  if (error.code === 'email_quota_reached') {
    let until = null;
    if (error.detail && error.detail.until) {
      until = error.detail.until;
    }
    status = { ...status, resting: true, until };
    render();
    restOnQuotaError(error, byId('emailAdd'), byId('emailRestingNote'));
    return;
  }
  byId('emailError').textContent = emailErrorText(error);
}

async function runPending() {
  const password = byId('emailPassword').value;
  if (pending === 'add') {
    let failure = null;
    try {
      await emailApi('/api/email/address', { action: 'start', password });
    } catch (error) {
      if (error.code !== 'email_quota_reached') {
        throw error;
      }
      failure = error;
    }
    closeForm();
    afterSend(failure);
  } else if (pending === 'remove') {
    status = await emailApi('/api/email/address', { action: 'remove', password });
    closeForm();
  } else if (pending === 'clear') {
    status = await emailApi('/api/email/address', { action: 'clear', password });
    codeSent = false;
    closeForm();
    announce(emailT('email.cleared'));
  } else if (pending === 'set') {
    const answer = await emailApi('/api/email/address', { action: 'set', email: byId('emailNew').value, password });
    status = answer;
    closeForm();
    if (answer.sendError) {
      afterSend({ code: answer.sendError, detail: { until: answer.until } });
    } else if (answer.sent) {
      afterSend(null);
    }
  }
  render();
  if (codeSent) {
    byId('emailCode').focus();
  }
}

// Opens the form for a change. Without a password to ask for (and nothing
// to type), the change runs at once.
function begin(kind) {
  pending = kind;
  byId('emailError').textContent = '';
  if (kind !== 'set' && status.asksPassword === false) {
    let button = byId('emailRemove');
    if (kind === 'add') {
      button = byId('emailAdd');
    } else if (kind === 'clear') {
      button = byId('emailClear');
    }
    withButton(button, byId('emailError'), runPending).then(() => {
      pending = null;
      render();
    });
    return;
  }
  render();
  if (kind === 'set') {
    byId('emailNew').focus();
  } else {
    byId('emailPassword').focus();
  }
}

async function submitForm(event) {
  event.preventDefault();
  await withButton(byId('emailPasswordSubmit'), byId('emailError'), runPending);
}

async function submitCode(event) {
  event.preventDefault();
  await withButton(byId('emailCodeSubmit'), byId('emailError'), async () => {
    status = await emailApi('/api/email/address', { action: 'confirm', code: byId('emailCode').value });
    codeSent = false;
    byId('emailCode').value = '';
    render();
    announce(emailT('email.done'));
  });
}

async function confirmFromLink(token) {
  try {
    status = await emailApi('/api/email/address', { action: 'confirm', link: token });
    render();
    announce(emailT('email.done'));
  } catch (error) {
    byId('emailError').textContent = emailErrorText(error);
  }
}

export async function startEmailBox() {
  byId('emailAdd').addEventListener('click', () => begin('add'));
  byId('emailRemove').addEventListener('click', () => begin('remove'));
  byId('emailClear').addEventListener('click', () => begin('clear'));
  byId('emailAddAddress').addEventListener('click', () => begin('set'));
  byId('emailChange').addEventListener('click', () => begin('set'));
  byId('emailPasswordForm').addEventListener('submit', submitForm);
  byId('emailCodeForm').addEventListener('submit', submitCode);
  byId('emailPasswordCancel').addEventListener('click', () => {
    closeForm();
    render();
  });

  const linkToken = new URLSearchParams(location.search).get('emailConfirm');
  try {
    status = await emailApi('/api/email/address');
  } catch (error) {
    if (error.code === 'signed_out' && linkToken) {
      location.assign(signInUrl(`/edit?emailConfirm=${linkToken}`));
    }
    return;
  }
  render();
  const token = takeQueryToken('emailConfirm');
  if (token) {
    await confirmFromLink(token);
  }
}
