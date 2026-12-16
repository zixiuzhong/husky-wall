// Only public, live payment destinations belong in the wall's navigation.
export function donationLink(configured) {
  if (typeof configured !== 'string' || !configured.trim()) return null;
  let url;
  try { url = new URL(configured.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const {hostname,pathname}=url;
  if (hostname==='buy.stripe.com' && /^\/[a-zA-Z0-9]{12,}\/?$/.test(pathname)) {
    return url.origin+pathname;
  }
  if ((hostname==='www.paypal.com' || hostname==='paypal.com') && /^\/donate\/?$/.test(pathname)) {
    const id=url.searchParams.get('hosted_button_id');
    if (id && /^[A-Z0-9]{13}$/.test(id)) return 'https://www.paypal.com/donate?hosted_button_id='+id;
  }
  if (['paypal.me','www.paypal.me','ko-fi.com','www.ko-fi.com'].includes(hostname)) {
    const handle=pathname.match(/^\/([a-z0-9_-]{1,64})\/?$/i)?.[1];
    if (!handle || /^(?:login|signup|sign-up|register|discover|explore|dashboard|manage|about|home|test|sandbox|yourname|yourusername)$/i.test(handle)) return null;
    return url.origin+'/'+handle;
  }
  return null;
}
