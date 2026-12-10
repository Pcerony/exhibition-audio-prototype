import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type decodeQr from 'jsqr';
import { extractTagToken } from '../../domain/tagPlacement';
import type { LocateMessages } from './locateMessages';

type CameraProps = { m: LocateMessages; onToken: (token: string) => void };
const ScannerCamera = lazy(async () => {
  const { default: decode } = await import('jsqr');
  return { default: (props: CameraProps) => <Camera {...props} decode={decode} /> };
});

export default function QrScannerModal({ m, onToken, onClose }: CameraProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} className="locate-dialog" aria-label={m.qr} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2>{m.qr}</h2><button type="button" autoFocus aria-label={m.close} onClick={onClose}><X aria-hidden="true" /></button></header>
    <Suspense fallback={<p role="status">{m.loading}</p>}>
      <ScannerCamera m={m} onToken={onToken} />
    </Suspense>
  </dialog>;
}

function Camera({ m, onToken, decode }: CameraProps & { decode: typeof decodeQr }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'invalidQr' | 'cameraError'>('loading');
  useEffect(() => {
    const preview = video.current!, buffer = canvas.current!;
    const context = buffer.getContext('2d', { willReadFrequently: true });
    let stream: MediaStream | undefined;
    let active = true;
    let frame = 0;
    let lastScan = 0;
    function stop() {
      active = false;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
    }
    function onVisibility() {
      if (document.hidden) {
        stop();
        setState('cameraError');
      }
    }
    function scan(time: number) {
      if (!active || !context) return;
      if (time - lastScan >= 80 && preview.readyState >= 2 && preview.videoWidth > 0) {
        lastScan = time;
        const scale = Math.min(1, 640 / Math.max(preview.videoWidth, preview.videoHeight));
        const w = Math.max(1, Math.round(preview.videoWidth * scale));
        const h = Math.max(1, Math.round(preview.videoHeight * scale));
        if (buffer.width !== w) buffer.width = w;
        if (buffer.height !== h) buffer.height = h;
        context.drawImage(preview, 0, 0, w, h);
        const result = decode(context.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
        if (result) {
          const token = extractTagToken(result.data);
          if (token) { stop(); onToken(token); return; }
          setState('invalidQr');
        }
      }
      frame = requestAnimationFrame(scan);
    }
    document.addEventListener('visibilitychange', onVisibility);
    void (async () => {
      try {
        if (!context || document.hidden) throw Error();
        const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (!active) { camera.getTracks().forEach(track => track.stop()); return; }
        stream = camera;
        preview.srcObject = camera;
        await preview.play();
        if (active) { setState('ready'); frame = requestAnimationFrame(scan); }
      } catch {
        if (active) { stop(); setState('cameraError'); }
      }
    })();
    return () => { document.removeEventListener('visibilitychange', onVisibility); stop(); };
  }, [onToken, decode]);
  return <>
    <video ref={video} playsInline muted autoPlay aria-label={m.qr} hidden={state === 'cameraError'} />
    <canvas ref={canvas} hidden />
    {state !== 'ready' && <p role="status">{m[state]}</p>}
  </>;
}
