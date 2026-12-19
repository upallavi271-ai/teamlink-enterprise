// Smart Scan & Pay - reads a QR from the device camera (asks permission once, stops the camera as soon as a QR is read or the
// screen is left) or from an uploaded image. It only decodes text; the parent validates it as a UPI QR.
import { useEffect, useRef, useState } from 'react';

async function decoder() {
  const m = await import('jsqr');
  return m.default || m;
}

function decodeCanvas(jsQR, ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h);
  const hit = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
  return hit && hit.data ? hit.data : null;
}

export async function decodeImageFile(file) {
  if (!/^image\//.test(file.type)) throw new Error('Choose an image file (PNG, JPG or WebP) that shows the QR.');
  if (file.size > 8 * 1024 * 1024) throw new Error('That image is larger than 8 MB.');
  const jsQR = await decoder();
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('That image could not be opened.')); i.src = url; });
    // Try the full picture, then a smaller one: big phone photos decode better scaled down.
    for (const maxSide of [2000, 1200, 800]) {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * k)); const h = Math.max(1, Math.round(img.height * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const t = decodeCanvas(jsQR, ctx, w, h);
      if (t) return t;
    }
    throw new Error('No QR code was found in that image. Use a clear, straight picture of the QR.');
  } finally { URL.revokeObjectURL(url); }
}

export default function QrScanner({ onText, onError, disabled }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timer = useRef(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const stop = () => {
    if (timer.current) { cancelAnimationFrame(timer.current); timer.current = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    if (videoRef.current) videoRef.current.srcObject = null;
    setOn(false);
  };
  useEffect(() => stop, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    setNote(''); onError('');
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onError('The camera needs a secure (https) page and a browser that supports it. Upload a picture of the QR instead.');
      return;
    }
    setBusy(true);
    try {
      const jsQR = await decoder();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      setOn(true);
      const v = videoRef.current;
      v.srcObject = stream; v.setAttribute('playsinline', 'true');
      await v.play();
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d', { willReadFrequently: true });
      let last = 0;
      const tick = (now) => {
        if (!streamRef.current) return;
        timer.current = requestAnimationFrame(tick);
        if (now - last < 120 || v.readyState < 2 || !v.videoWidth) return; // about 8 looks a second
        last = now;
        const k = Math.min(1, 640 / v.videoWidth);
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        ctx.drawImage(v, 0, 0, c.width, c.height);
        const t = decodeCanvas(jsQR, ctx, c.width, c.height);
        if (t) { stop(); onText(t); }
      };
      timer.current = requestAnimationFrame(tick);
    } catch (e) {
      stop();
      const n = e && e.name;
      if (n === 'NotAllowedError' || n === 'SecurityError') onError('Camera permission was refused. Allow the camera for this site in the browser settings, or upload a picture of the QR.');
      else if (n === 'NotFoundError' || n === 'OverconstrainedError') onError('No camera was found on this device. Upload a picture of the QR instead.');
      else if (n === 'NotReadableError') onError('The camera is in use by another app. Close it and try again.');
      else onError('The camera could not be started. Upload a picture of the QR instead.');
    } finally { setBusy(false); }
  }

  async function fromFile(f) {
    if (!f) return;
    onError(''); setBusy(true); setNote('Reading the image…');
    try { onText(await decodeImageFile(f)); } catch (e) { onError(e.message || 'That image could not be read.'); } finally { setBusy(false); setNote(''); }
  }

  return (
    <div>
      {on && (
        <div className="sp-video" aria-label="Camera preview">
          <video ref={videoRef} muted playsInline />
          <div className="sp-frame" />
        </div>
      )}
      {!on && <video ref={videoRef} muted playsInline style={{ display: 'none' }} />}
      <div className="sp-actions" style={{ marginTop: on ? 10 : 0 }}>
        {!on
          ? <button type="button" className="btn btn-primary" disabled={disabled || busy} onClick={start}>{busy ? 'Please wait…' : '📷 Scan with camera'}</button>
          : <button type="button" className="btn" onClick={stop}>Stop camera</button>}
        <label className={`btn${disabled || busy ? ' disabled' : ''}`} style={{ cursor: 'pointer' }}>
          🖼 Upload QR image
          <input type="file" accept="image/*" hidden disabled={disabled || busy} onChange={(e) => { fromFile(e.target.files && e.target.files[0]); e.target.value = ''; }} />
        </label>
      </div>
      {on && <div className="small-muted" style={{ marginTop: 6 }}>Hold the UPI QR inside the frame. The camera stops as soon as it is read.</div>}
      {note && <div className="small-muted" style={{ marginTop: 6 }}>{note}</div>}
    </div>
  );
}
