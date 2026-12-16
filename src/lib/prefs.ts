import type { Account } from '../../shared/account';

/** Datos que solo viven en este móvil: de quién es y el cronómetro de descanso en curso. */
const KEY = 'gym.key';
const REST = 'gym.rest';
export const ACCOUNT = 'gym.account';
const ADOPT = 'gym.adopt';
const BROWSER = 'gym.browser';

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* modo privado */ }
};

/** Última cuenta que entró aquí. La sesión va en una cookie que JavaScript no puede leer. */
export const loadAccount = (): Account | null => {
  try { return JSON.parse(read(ACCOUNT) ?? 'null'); } catch { return null; }
};
export const saveAccount = (account: Account | null) => write(ACCOUNT, account && JSON.stringify(account));

/** Cuenta que está recibiendo los datos de la versión de un solo usuario, hasta que se confirman */
export const getAdopting = () => read(ADOPT);
export const setAdopting = (userId: string | null) => write(ADOPT, userId);

/** Ha elegido usarla desde el navegador: no se le insiste en instalarla */
export const skipsInstall = () => read(BROWSER) === '1';
export const setSkipsInstall = () => write(BROWSER, '1');

/** Clave de la versión de un solo usuario */
export const getApiKey = () => read(KEY);
export const setApiKey = (key: string | null) => write(KEY, key?.trim() || null);

export interface RestState {
  /** Instante en que termina el descanso (ms). El tiempo restante se calcula con esto, no con un contador */
  endsAt: number;
  total: number;
  label: string;
  /** true cuando ya sonó el aviso */
  fired?: boolean;
}

export const loadRest = (): RestState | null => {
  try { return JSON.parse(read(REST) ?? 'null'); } catch { return null; }
};
export const saveRest = (rest: RestState | null) => write(REST, rest && JSON.stringify(rest));
