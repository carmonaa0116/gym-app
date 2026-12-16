/** De quién son los datos que hay abiertos en este móvil. */
import type { Account } from '../../shared/account';
import { getApiKey } from '../lib/prefs';
import { createStore } from '../lib/store';

export type Access =
  | { kind: 'loading' }
  /** Nadie ha entrado aquí: registro o entrada */
  | { kind: 'none' }
  /** Versión de un solo usuario, hasta que crea su cuenta. Todo sigue funcionando */
  | { kind: 'legacy' }
  /** Con la sesión caducada o sin red sigue siendo 'account': se entrena igual */
  | { kind: 'account'; account: Account };

export const accessStore = createStore<Access>({ kind: 'loading' });

/** Cabeceras con las que se identifica esta app. null = no hay cuenta con la que hablar. */
export function identity(): Record<string, string> | null {
  const access = accessStore.get();
  // X-Account no da permisos: el servidor la compara con la sesión y rechaza si no coinciden
  if (access.kind === 'account') return { 'X-Account': access.account.id };
  const key = access.kind === 'legacy' ? getApiKey() : null;
  return key ? { 'X-API-KEY': key } : null;
}
