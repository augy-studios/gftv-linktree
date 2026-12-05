// Email as a sign-in step, on the project's own sign-in page. Two pieces,
// each wired once by that page:
//
//   wireEmailButton  "Email me a code" on the second step: greys out while
//                    the quota is used up, and sends the code through the
//                    project's own sign-in route. The code is then typed in
//                    the page's existing code field, like an authenticator
//                    code, and sent with method "email".
//   followEmailLink  /login#email=<token>: the emailed link, which signs in
//                    only the browser that asked for the email.

import { emailT, emailErrorText, withButton, showEmailResting, restOnQuotaError, takeHashToken } from './email-ui.js';

// button, note: the "Email me a code" button and its resting line.
// quota: { resting, until } from the sign-in step's answer (emailQuota).
// send(): POSTs the project's "email-send" step; throws an EmailApiError
// (or anything with .code) when refused. onSent(message): after the email
// went, with "Email sent. Check your inbox..." for the page to show.
export function wireEmailButton({ button, note, errorBox, quota, send, onSent }) {
  showEmailResting(button, note, quota);
  button.addEventListener('click', () => {
    withButton(button, errorBox, async () => {
      try {
        await send();
      } catch (error) {
        if (restOnQuotaError(error, button, note)) {
          return;
        }
        throw error;
      }
      if (onSent) {
        onSent(emailT('email.sent'));
      }
    });
  });
}

// When the page was opened from the email's link: shows a line while it
// works, POSTs the token with useLink(token) (the project's "email-link"
// step), then calls onSignedIn(). Returns whether there was a link.
export async function followEmailLink({ statusBox, useLink, onSignedIn }) {
  const token = takeHashToken('email');
  if (!token) {
    return false;
  }
  statusBox.textContent = emailT('email.link-busy');
  try {
    await useLink(token);
  } catch (error) {
    statusBox.textContent = emailErrorText(error);
    return true;
  }
  onSignedIn();
  return true;
}
