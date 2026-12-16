import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Root } from './app';
import './index.css';

/** Si algo se rompe, en vez de una pantalla negra se ve qué pasó. Los datos siguen guardados en el móvil. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="text-xl font-extrabold">Algo ha fallado</p>
          <p className="mt-2 text-dim">Tus datos siguen guardados en este móvil. Cierra y vuelve a abrir la app.</p>
          <p className="mt-4 break-words text-xs text-faint">{this.state.error.message}</p>
          <button onClick={() => location.reload()} className="mt-6 min-h-12 rounded-xl bg-plate-yellow px-6 font-bold text-black">Recargar</button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
      <Root />
    </Boundary>
  </StrictMode>,
);

// La app se guarda en el móvil para abrirse sin red. Solo en la versión final, no mientras se programa.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
