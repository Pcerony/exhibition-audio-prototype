import { useId, useLayoutEffect, useRef } from 'react';
import { Hash, MapPin, ScanLine, SmartphoneNfc, X } from 'lucide-react';
import type { LocateMessages } from './locateMessages';

const stepIcons = [SmartphoneNfc, ScanLine, Hash, MapPin];

export function LocateGuide({ m, onClose }: { m: LocateMessages; onClose: () => void }) {
  const title = useId();
  const close = useRef<HTMLButtonElement>(null);
  const start = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => { start.current?.focus(); }, []);

  return <div className="locate-guide-backdrop" onClick={event => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="locate-guide" role="dialog" aria-modal="true" aria-labelledby={title}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        } else if (event.key === 'Tab') {
          event.preventDefault();
          (event.target === close.current ? start : close).current?.focus();
        }
      }}>
      <header className="locate-guide-header">
        <h2 id={title}>{m.guideTitle}</h2>
        <button ref={close} type="button" aria-label={m.guideClose} onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <ol>
        {m.guideSteps.map((step, index) => {
          const Icon = stepIcons[index];
          return <li key={step}><Icon size={20} aria-hidden="true" />{step}</li>;
        })}
      </ol>
      <button ref={start} type="button" className="locate-guide-start" onClick={onClose}>{m.guideStart}</button>
    </section>
  </div>;
}
