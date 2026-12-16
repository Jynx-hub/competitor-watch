// Domain parsing shared by the API routes and the form. No Node imports: the client bundles it.
// Any TLD counts (.ai, .io, .co, .app, .dev, .so, .xyz, country codes); nothing here assumes .com.
export type Identity = { name: string; domain: string | null };

// Generic label.tld shape: one or more labels, then any alphabetic TLD of 2+ letters (or a
// punycode one). There is no TLD list: foo.ai, bar.io, baz.co.uk, qux.studio, x.technology all pass.
export const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i;

// Second-level labels that are part of a country suffix: acme.co.uk, acme.com.au.
const SECOND_LEVEL = new Set(["co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "gob", "nom", "ltd", "plc"]);

// "https://www.Glasser.ai:443/pricing?x=1" → "glasser.ai"; null when it is not a domain.
export function parseHost(raw: string): string | null {
  let bare = raw
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^[^@]*@/, "")
    .replace(/:\d*$/, "")
    .replace(/\.$/, "")
    .toLowerCase();
  // Unicode names (münchen.de) validate in their punycode form.
  if (/[^\x00-\x7f]/.test(bare)) {
    try {
      bare = new URL(`http://${bare}`).hostname;
    } catch {
      return null;
    }
  }
  // "www." is dropped only when a domain is left behind it ("www.ai" is itself a domain).
  const noWww = bare.replace(/^www\./, "");
  if (DOMAIN_RE.test(noWww)) return noWww;
  return DOMAIN_RE.test(bare) ? bare : null;
}

// "docs.acme.co.uk" → "acme.co.uk"; "app.glasser.ai" → "glasser.ai".
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().split(".");
  const n = labels.length;
  const twoPart = n >= 3 && labels[n - 1].length === 2 && SECOND_LEVEL.has(labels[n - 2]);
  return labels.slice(twoPart ? -3 : -2).join(".");
}

// The brand part of a host: "perplexity" for perplexity.ai, "acme" for acme.co.uk.
export function brandLabel(host: string): string {
  return registrableDomain(host).split(".")[0];
}

// A typed entry is a domain or URL (kept with the TLD as typed) or a plain name.
export function parseIdentity(raw: string): Identity {
  const input = raw.trim();
  const domain = parseHost(input);
  if (!domain) return { name: input, domain: null };
  const brand = brandLabel(domain);
  return { name: brand.charAt(0).toUpperCase() + brand.slice(1), domain };
}
