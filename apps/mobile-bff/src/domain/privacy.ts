/** Enmascarado de documento (misma función que `platform/graphql/src/domain/privacy.ts`): solo salen los últimos caracteres; el número completo no sale del BFF. */
export function maskDocument(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) return '****';
  const visible = value.length > 6 ? 3 : value.length > 3 ? 2 : 0;
  return `${'*'.repeat(Math.max(4, value.length - visible))}${visible ? value.slice(-visible) : ''}`;
}
