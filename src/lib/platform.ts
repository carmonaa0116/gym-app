/** Dónde se está ejecutando la app, para explicar cómo instalarla. */

export type Place =
  | 'app'        // instalada, o en un ordenador: nada que explicar
  | 'embedded'   // navegador dentro de WhatsApp, Instagram…: ahí no se puede instalar ni guardar bien
  | 'ios'
  | 'android';

export function detectPlace(agent: string, standalone: boolean, touchMac = false): Place {
  if (standalone) return 'app';
  if (/WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Messenger|Telegram|Line\/|TikTok|musical_ly|Snapchat|; wv\)/i.test(agent)) return 'embedded';
  // El iPad se presenta como un Mac: se distingue porque tiene pantalla táctil
  if (/iPhone|iPad|iPod/.test(agent) || touchMac) return 'ios';
  return /Android/.test(agent) ? 'android' : 'app';
}

export const currentPlace = (): Place => detectPlace(
  navigator.userAgent,
  (navigator as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches,
  navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1,
);

/** Chrome en Android ofrece instalar con un botón, pero solo si se guarda su aviso a tiempo. */
interface InstallPrompt extends Event { prompt: () => Promise<unknown> }
let installPrompt: InstallPrompt | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event as InstallPrompt;
  });
}
export const canInstall = () => installPrompt !== null;
export const install = async () => { await installPrompt?.prompt(); };

/** Abre la hoja de compartir (WhatsApp…). Donde no la hay, copia. */
export async function share(text: string): Promise<'shared' | 'copied'> {
  try {
    if (navigator.share) {
      await navigator.share({ text });
      return 'shared';
    }
  } catch (error) {
    if ((error as DOMException).name === 'AbortError') return 'shared'; // cerró la hoja
  }
  await navigator.clipboard.writeText(text);
  return 'copied';
}
