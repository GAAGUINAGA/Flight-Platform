import { URL } from 'node:url';
// Coincidencia de orígenes propios (lista blanca de propagación y de server.address). Sin dependencias.
interface OriginRule { host: string; port?: number }

function parseRule(entry: string): OriginRule | undefined {
  const text = entry.trim().toLowerCase();
  if (!text) return undefined;
  try {
    if (text.includes('://')) {
      const url = new URL(text);
      return { host: url.hostname, port: url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80 };
    }
  } catch { return undefined; }
  const index = text.lastIndexOf(':');
  if (index > 0 && /^\d+$/.test(text.slice(index + 1))) return { host: text.slice(0, index), port: Number(text.slice(index + 1)) };
  return { host: text };
}

export function createOriginMatcher(entries: string[]): (host: unknown, port: unknown) => boolean {
  const rules = entries.map(parseRule).filter((rule): rule is OriginRule => rule !== undefined);
  return (host, port) => {
    if (typeof host !== 'string' || host === '') return false;
    const normalized = host.toLowerCase().replace(/^\[|\]$/g, '');
    const numericPort = port === undefined || port === null || port === '' ? undefined : Number(port);
    return rules.some((rule) => rule.host === normalized && (rule.port === undefined || rule.port === numericPort));
  };
}
