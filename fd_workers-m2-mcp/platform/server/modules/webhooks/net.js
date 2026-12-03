// Outbound URL checks for webhooks. Handbook section 18: only public https addresses.
import net from 'node:net';

function ipv4ToInt(ip) {
  return ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}
const V4_BLOCKS = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].map(([a, bits]) => [ipv4ToInt(a), bits]);

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => n >>> (32 - bits) === base >>> (32 - bits));
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    if (s === '::1' || s === '::') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPrivateIp(mapped[1]);
    // IPv4-mapped in hex form, e.g. ::ffff:7f00:1 (how URL() writes [::ffff:127.0.0.1])
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
    if (hex) {
      const a = parseInt(hex[1], 16);
      const b = parseInt(hex[2], 16);
      return isPrivateIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`);
    }
    return s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80');
  }
  return true;
}

/** Throws an Error with a user message if the URL may not be called. Resolves the host first. */
export async function assertPublicUrl(ctx, raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('URL is not valid');
  }
  if (u.protocol !== 'https:') throw new Error('Webhook URLs must use https');
  if (u.username || u.password) throw new Error('URLs with credentials are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal'))
    throw new Error('Webhook URLs must be public addresses');
  const addrs = net.isIP(host) ? [{ address: host }] : await ctx.dnsLookup(host);
  if (!addrs.length) throw new Error('Host does not resolve');
  for (const a of addrs)
    if (isPrivateIp(a.address)) throw new Error('Webhook URLs must be public addresses');
  return u;
}
