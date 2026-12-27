/**
 * Where a browser goes once it is signed out: the sign-in page, or on to the
 * sign-in service's own sign-out where the instance names one. That is a form
 * post and never a link: the browser itself names this instance as the page
 * the form came from, which is how the service tells it from a page of anybody
 * else's. It is sent only here, after this instance has ended the session, so
 * no address of the instance leads there by itself. Inside another page the
 * service would not be drawn, so there the sign-in page stands as ever.
 *
 * Call it last: whatever told this page before that its account changed may
 * have begun a reload, and the later navigation is the one that stands.
 */
export function goSignedOut(signOutUrl?: string): void {
  if (!signOutUrl || window.top !== window.self) {
    window.location.replace(new URL("/sign-in", window.location.origin).href);
    return;
  }
  const form = document.createElement("form");
  form.method = "post"; form.action = signOutUrl; form.hidden = true;
  document.body.append(form);
  form.submit();
}
