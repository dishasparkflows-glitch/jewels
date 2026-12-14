const https = require('https');
const net = require('net');
const { getTenantIpInfoConfig } = require('./tenantCredentials');

const DEFAULT_TIMEOUT_MS = 3000;

function normalizeIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return '';
  let ip = rawIp.trim();
  if (!ip) return '';

  // Strip IPv6 zone ID if present (e.g., fe80::1%eth0)
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }

  // Normalize IPv4-mapped IPv6 addresses (e.g., ::ffff:203.0.113.10)
  if (ip.toLowerCase().startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) {
      return mapped;
    }
  }

  // Strip IPv4 port if accidentally included (e.g., 203.0.113.10:12345)
  if (ip.includes('.') && ip.includes(':') && !ip.includes('::')) {
    const [host] = ip.split(':');
    if (net.isIPv4(host)) {
      return host;
    }
  }

  return ip;
}

function isPublicIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;

  if (a === 0) return false; // 0.0.0.0/8 "this network"
  if (a === 10) return false; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 CGNAT
  if (a === 127) return false; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return false; // 192.168.0.0/16 RFC1918
  if (a >= 224) return false; // multicast & reserved

  return true;
}

function isPublicIpv6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return false; // unspecified / loopback
  if (lower.startsWith('fc') || lower.startsWith('fd')) return false; // unique local fc00::/7
  if (/^fe[89ab][0-9a-f]:/i.test(lower)) return false; // link-local fe80::/10
  if (lower.startsWith('ff')) return false; // multicast ff00::/8
  return true;
}

function isPublicIp(rawIp) {
  const ip = normalizeIp(rawIp);
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) return isPublicIpv4(ip);
  if (ipVersion === 6) return isPublicIpv6(ip);
  return false;
}

/**
 * Extracts the visitor IP safely from an Express request.
 * Express `req.ip` only honors forwarded headers when `app.set('trust proxy', ...)`
 * is explicitly configured for trusted proxies.
 */
function extractClientIp(req) {
  if (!req) return '';
  const candidate = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || '';
  const normalized = normalizeIp(String(candidate));
  return net.isIP(normalized) !== 0 ? normalized : '';
}

function defaultHttpGetJson(url, { headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    const request = https.get(url, { headers, timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          finish({ ok: false, status: res.statusCode, data: null });
          return;
        }
        try {
          finish({ ok: true, status: res.statusCode, data: JSON.parse(body) });
        } catch {
          finish({ ok: false, status: res.statusCode, data: null });
        }
      });
    });

    request.on('timeout', () => {
      request.destroy();
      finish({ ok: false, status: 408, data: null });
    });

    request.on('error', () => {
      finish({ ok: false, status: 0, data: null });
    });
  });
}

/**
 * Queries the IPinfo Lite API for a public IP address and returns an ISO 3166-1 alpha-2
 * country code (e.g., "US", "IN", "GB") or null if unavailable.
 */
async function fetchCountryCodeFromIp(rawIp, options = {}) {
  const ip = normalizeIp(rawIp);
  if (!ip || !isPublicIp(ip)) {
    return null;
  }

  const token = String(
    options.token !== undefined
      ? options.token
      : (await getTenantIpInfoConfig()).token
  ).trim();
  if (!token) {
    return null;
  }

  const httpGetJson = options.httpGetJson || defaultHttpGetJson;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const url = `https://api.ipinfo.io/lite/${encodeURIComponent(ip)}`;

  try {
    const response = await httpGetJson(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      timeoutMs,
    });

    if (!response?.ok || !response.data || typeof response.data !== 'object') {
      return null;
    }

    const rawCode = response.data.country_code || response.data.country || '';
    const countryCode = String(rawCode).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      return null;
    }

    return countryCode;
  } catch {
    return null;
  }
}

module.exports = {
  normalizeIp,
  isPublicIp,
  extractClientIp,
  fetchCountryCodeFromIp,
};
