import { promises as dns } from "node:dns";
import net from "node:net";

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number.parseInt(p, 10) : Number.NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isPrivateOrReservedIpv4Octets([a, b]: [number, number, number, number]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud IMDS 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT & Alibaba Cloud IMDS 100.100.100.200
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark / TUN fake-IP pool
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function extractMappedIpv4OctetsFromIpv6(hostNoBrackets: string): [number, number, number, number] | null {
  const lower = hostNoBrackets.toLowerCase();
  // Dotted IPv4-mapped or IPv4-compatible IPv6: ::ffff:127.0.0.1 or ::127.0.0.1
  const dottedMatch = lower.match(/^(?:::ffff:|::)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dottedMatch?.[1]) {
    return parseIpv4Octets(dottedMatch[1]);
  }
  // Hex IPv4-mapped IPv6 normalized by WHATWG URL: ::ffff:7f00:1 or 0:0:0:0:0:ffff:a9fe:a9fe
  const hexMatch = lower.match(
    /^(?:::|(?:0+:){5})ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
  );
  if (hexMatch?.[1] && hexMatch[2]) {
    const hi = Number.parseInt(hexMatch[1], 16);
    const lo = Number.parseInt(hexMatch[2], 16);
    return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
  }
  return null;
}

/**
 * Checks whether a hostname or IP literal targets loopback, RFC1918 private LAN,
 * CGNAT, link-local, cloud instance metadata (AWS/GCP/Azure/Alibaba IPv4 & IPv6),
 * or IPv4-mapped IPv6 representations.
 */
export function isPrivateOrMetadataHost(hostname: string): boolean {
  let h = hostname.trim().toLowerCase();
  if (!h) return true;
  if (h.startsWith("[") && h.endsWith("]")) {
    h = h.slice(1, -1);
  }
  // Strip IPv6 zone index (%25en0 / %en0)
  const pctIdx = h.indexOf("%");
  if (pctIdx !== -1) {
    h = h.slice(0, pctIdx);
  }

  if (
    h === "localhost" ||
    h === "localhost." ||
    h.endsWith(".localhost") ||
    h === "0.0.0.0" ||
    h === "::" ||
    h === "::1" ||
    h === "0:0:0:0:0:0:0:0" ||
    h === "0:0:0:0:0:0:0:1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }

  const ipv4 = parseIpv4Octets(h);
  if (ipv4) {
    return isPrivateOrReservedIpv4Octets(ipv4);
  }

  // Single-integer / hex / octal IPv4 forms before URL normalization (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(h)) {
    return true;
  }

  const mappedIpv4 = extractMappedIpv4OctetsFromIpv6(h);
  if (mappedIpv4) {
    return isPrivateOrReservedIpv4Octets(mappedIpv4);
  }

  if (net.isIPv6(h)) {
    // Unique local fc00::/7 (includes AWS IPv6 IMDS fd00:ec2::254), link-local fe80::/10, multicast ff00::/8
    if (/^(?:fc|fd|fe[89ab]|ff)/i.test(h)) {
      return true;
    }
  }

  return false;
}

/**
 * Validates secondary media download URLs returned by upstream TTS / Image providers
 * against protocol downgrade, private/metadata IPs, IPv4-mapped IPv6 bypasses, and DNS rebinding.
 */
export async function assertSafeSecondaryMediaUrl(
  rawUrl: string,
  options: {
    allowLoopbackHttp: boolean;
    resolveDns?: boolean;
    kindLabel: "语音音频" | "生成图片";
  },
): Promise<void> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error(`接口返回的${options.kindLabel}下载 URL 格式非法`);
  }

  const host = u.hostname.toLowerCase();
  const strippedHost = host.replace(/^\[|\]$/g, "");
  const isLoopback =
    strippedHost === "localhost" ||
    strippedHost === "127.0.0.1" ||
    strippedHost === "::1";

  if (options.allowLoopbackHttp && isLoopback && (u.protocol === "http:" || u.protocol === "https:")) {
    return;
  }
  if (u.protocol !== "https:") {
    throw new Error(`安全拦截：远程${options.kindLabel}下载 URL 必须使用 HTTPS 协议`);
  }
  if (isPrivateOrMetadataHost(host)) {
    throw new Error(`安全拦截：已拒绝访问内网或云元数据地址的${options.kindLabel} URL`);
  }

  if (options.resolveDns && net.isIP(strippedHost) === 0) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(strippedHost, { all: true });
    } catch {
      throw new Error(`无法解析远程${options.kindLabel}域名 "${strippedHost}"`);
    }
    if (records.length === 0) {
      throw new Error(`远程${options.kindLabel}域名 "${strippedHost}" 无有效 DNS 记录`);
    }
    for (const rec of records) {
      if (isPrivateOrMetadataHost(rec.address)) {
        throw new Error(`安全拦截：远程${options.kindLabel}域名解析指向内网或元数据地址，已拒绝连接`);
      }
    }
  }
}
