/** Datos que solo viven en este móvil: la clave de acceso y el cronómetro de descanso en curso. */
const KEY = 'gym.key';
const REST = 'gym.rest';

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* modo privado */ }
};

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
