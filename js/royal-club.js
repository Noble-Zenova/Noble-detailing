'use strict';

// Royal Club page: perks → details → Stripe checkout → confirmation.
(() => {
  const PHONE = '+1 (613) 879-9461';
  const $ = id => document.getElementById(id);
  const views = { perks: $('clubPerks'), join: $('clubJoin'), done: $('clubDone') };
  const show = (name, focus = true) => {
    for (const [key, view] of Object.entries(views)) view.hidden = key !== name;
    if (!focus) return;
    window.scrollTo(0, 0);
    views[name].querySelector('h1').focus({ preventScroll: true });
  };
  const route = focus => show(location.hash === '#join' ? 'join' : 'perks', focus);
  const api = async (path, body) => {
    const response = await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || `Something went wrong. Please try again or call ${PHONE}.`), { status: response.status });
    return result;
  };

  // The winter note goes away by itself when mobile service is back.
  if (window.NOBLE_CATALOG?.mobileServiceAvailable()) $('clubWinter').remove();

  const form = $('clubForm'), error = $('clubError'), button = form.querySelector('button');
  const label = button.textContent;
  const setBusy = busy => {
    button.disabled = busy;
    button.textContent = busy ? 'Opening secure payment…' : label;
  };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    error.hidden = true;
    setBusy(true);
    try {
      const { checkoutUrl } = await api('/membership/join', Object.fromEntries(new FormData(form)));
      if (!/^https:\/\//.test(checkoutUrl || '')) throw new Error(`Secure payment couldn’t be opened. Please call ${PHONE}.`);
      location.assign(checkoutUrl);
    } catch (cause) {
      error.textContent = cause instanceof TypeError ? 'We couldn’t connect. Check your internet and try again.' : cause.message;
      if (cause.status === 409) {
        const login = document.createElement('a');
        login.href = 'booking.html?member=1';
        login.textContent = 'Member log in';
        login.style.textDecoration = 'underline';
        error.append(' ', login);
      }
      error.hidden = false;
      setBusy(false);
    }
  });
  // Coming back from Stripe with the browser's Back button restores the page as it was left.
  window.addEventListener('pageshow', event => { if (event.persisted) setBusy(false); });
  window.addEventListener('hashchange', () => route(true));

  const params = new URLSearchParams(location.search);
  const checkoutId = params.get('checkout');
  if (!checkoutId) {
    $('clubCancelled').hidden = !params.has('cancelled');
    if (params.has('cancelled')) history.replaceState(null, '', location.pathname);
    route(false);
    return;
  }
  show('done');
  api('/membership/confirm', { checkoutId }).then(({ email }) => {
    history.replaceState(null, '', location.pathname);
    $('clubDoneTitle').textContent = 'You’re a Royal Club member';
    $('clubDoneText').textContent = `Your membership is active, and a confirmation email is on its way to ${email}. Log in with that email when you book and your member prices apply automatically.`;
    $('clubDoneLink').hidden = false;
  }).catch(cause => {
    $('clubDoneTitle').textContent = 'We’re still confirming your payment';
    $('clubDoneText').textContent = cause.status === 402
      ? `Your payment is still processing. Watch for a confirmation email, or call ${PHONE}. Please don’t pay again.`
      : `If you paid, your membership will activate shortly and we’ll email you. Refresh this page to check again, or call ${PHONE}. Please don’t pay again.`;
  });
})();
