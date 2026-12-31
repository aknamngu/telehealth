export type AccessToken = { sub: number; role: 'ADMIN' | 'DOCTOR' | 'PATIENT'; exp: number };

export function isAccessToken(payload: unknown): payload is AccessToken {
  if (!payload || typeof payload !== 'object') return false;
  const value = payload as Record<string, unknown>;
  return Number.isSafeInteger(value.sub) && Number(value.sub) > 0
    && typeof value.role === 'string' && ['ADMIN', 'DOCTOR', 'PATIENT'].includes(value.role)
    && value.purpose === undefined
    && typeof value.exp === 'number' && value.exp > Date.now() / 1000;
}
