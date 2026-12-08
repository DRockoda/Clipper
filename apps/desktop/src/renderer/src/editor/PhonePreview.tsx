import type { Short } from '@clipper/core';
import { IconButton } from '@clipper/ui';
import { BatteryFull, Signal, Wifi, X } from 'lucide-react';
import { useCallback, useEffect, useRef, type CSSProperties } from 'react';
import { phoneBridge, setPhonePreview, usePhonePreview } from '../state/phone-preview';
import { Segmented, useElementSize } from './common';
import { PHONES, phoneModel, type PhoneModel } from './phone-models';

const MAKERS = ['Apple', 'Samsung', 'Google'] as const;

/**
 * The short on a phone: the picture the preview draws, shown on a screen with the real proportions of
 * the chosen phone, its cutout, status bar and bezel. It only shows: editing happens in the preview.
 */
export function PhonePreview({ short }: { short: Short | null }) {
  const deviceId = usePhonePreview((s) => s.deviceId);
  const fill = usePhonePreview((s) => s.fill);
  const phone = phoneModel(deviceId);
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const portrait = !!short && short.canvas.height > short.canvas.width;
  const crop = fill && portrait;

  // Points to pixels: the whole phone fits the box.
  const totalW = phone.width + phone.bezel.side * 2;
  const totalH = phone.height + phone.bezel.top + phone.bezel.bottom;
  const pad = 6; // room for the side buttons
  const k = Math.max(0, Math.min((box.width - pad * 2) / totalW, (box.height - 4) / totalH));

  const draw = useCallback(
    (src: HTMLCanvasElement): void => {
      const c = canvasRef.current;
      if (!c || k <= 0 || !src.width || !src.height) return;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(2, Math.round(phone.width * k * dpr));
      const h = Math.max(2, Math.round(phone.height * k * dpr));
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      const sa = src.width / src.height;
      const da = w / h;
      // Fill covers the screen (the sides are cropped); fit shows the whole frame with bars.
      const matchHeight = sa > da === crop;
      const dh = matchHeight ? h : w / sa;
      const dw = matchHeight ? h * sa : w;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
    },
    [k, phone.width, phone.height, crop],
  );

  useEffect(() => {
    phoneBridge.sink = draw;
    phoneBridge.redraw?.();
    return () => {
      if (phoneBridge.sink === draw) phoneBridge.sink = null;
    };
  }, [draw]);

  return (
    <aside
      className="flex w-[250px] shrink-0 flex-col gap-2 border-l border-border py-3 pr-3 pl-3"
      aria-label="Preview on a phone"
      data-phone-preview
    >
      <div className="flex items-center gap-1">
        <select
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs text-text outline-none"
          value={phone.id}
          onChange={(e) => setPhonePreview({ deviceId: e.target.value })}
          aria-label="Phone"
        >
          {MAKERS.map((maker) => (
            <optgroup key={maker} label={maker === 'Apple' ? 'Apple' : maker === 'Samsung' ? 'Samsung (Android)' : 'Google (Android)'}>
              {PHONES.filter((p) => p.maker === maker).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <IconButton label="Close the phone preview" size="sm" onClick={() => setPhonePreview({ open: false })}>
          <X size={14} />
        </IconButton>
      </div>
      <Segmented<'fill' | 'fit'>
        value={crop ? 'fill' : 'fit'}
        onChange={(v) => setPhonePreview({ fill: v === 'fill' })}
        options={[
          {
            value: 'fill',
            label: 'Fill',
            title: 'Fill the screen like a feed does: the sides of a tall phone crop the picture',
            disabled: !portrait,
          },
          { value: 'fit', label: 'Fit', title: 'Show the whole frame, with bars where it does not reach' },
        ]}
      />
      <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center" data-phone-box>
        {k > 0 && <Phone phone={phone} k={k} canvasRef={canvasRef} />}
      </div>
      <p className="text-center text-[11px] text-subtle">
        {phone.inches}″ · {phone.width} × {phone.height}
        {phone.maker === 'Apple' ? ' pt' : ' dp'}
        {phone.id === 'iphone-18-pro-max' ? ' (17 Pro Max screen)' : ''}
      </p>
    </aside>
  );
}

function Phone({ phone, k, canvasRef }: { phone: PhoneModel; k: number; canvasRef: React.RefObject<HTMLCanvasElement | null> }) {
  const { bezel } = phone;
  const px = (v: number): number => Math.round(v * k * 100) / 100;
  const bodyRadius = phone.radius + Math.min(bezel.side, 14) + (phone.radius === 0 ? 44 : 0);
  const screenRadius = phone.radius;
  const cutout = phone.cutoutSize;
  const ios = phone.status !== 'android';
  const bar: CSSProperties = { position: 'absolute', background: 'rgba(255,255,255,0.12)' };

  return (
    <div
      className="relative shrink-0"
      style={{
        width: px(phone.width + bezel.side * 2),
        height: px(phone.height + bezel.top + bezel.bottom),
        borderRadius: px(bodyRadius),
        background: phone.body,
        boxShadow: `inset 0 0 0 ${Math.max(1, px(1.2))}px rgba(255,255,255,0.16), 0 6px 22px rgba(0,0,0,0.55)`,
      }}
      data-phone={phone.id}
    >
      {/* Side buttons */}
      <span
        style={{ ...bar, right: -px(2), top: px(phone.height * 0.2), width: px(2), height: px(phone.height * 0.09), borderRadius: 2 }}
      />
      <span
        style={{ ...bar, left: -px(2), top: px(phone.height * 0.16), width: px(2), height: px(phone.height * 0.05), borderRadius: 2 }}
      />
      <span
        style={{ ...bar, left: -px(2), top: px(phone.height * 0.23), width: px(2), height: px(phone.height * 0.07), borderRadius: 2 }}
      />
      <div
        className="absolute overflow-hidden bg-black"
        style={{
          left: px(bezel.side),
          top: px(bezel.top),
          width: px(phone.width),
          height: px(phone.height),
          borderRadius: px(screenRadius),
        }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 size-full" data-phone-canvas />
        {/* Status bar */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between text-white"
          style={{
            height: px(ios && phone.status === 'ios-island' ? 54 : 28),
            paddingLeft: px(phone.status === 'ios-island' ? 40 : phone.status === 'ios-classic' ? 0 : 22),
            paddingRight: px(phone.status === 'ios-island' ? 36 : phone.status === 'ios-classic' ? 8 : 18),
            fontSize: px(phone.status === 'ios-island' ? 16 : 13),
            fontWeight: 600,
            textShadow: '0 0 4px rgba(0,0,0,0.55)',
            justifyContent: phone.status === 'ios-classic' ? 'center' : 'space-between',
            paddingTop: px(phone.status === 'ios-island' ? 4 : 0),
          }}
        >
          <span>9:41</span>
          {phone.status !== 'ios-classic' && (
            <span className="flex items-center" style={{ gap: px(4) }}>
              <Signal size={px(phone.status === 'ios-island' ? 15 : 12)} strokeWidth={2.6} />
              <Wifi size={px(phone.status === 'ios-island' ? 15 : 12)} strokeWidth={2.6} />
              <BatteryFull size={px(phone.status === 'ios-island' ? 20 : 15)} strokeWidth={2} />
            </span>
          )}
        </div>
        {/* Cutout */}
        {phone.cutout !== 'none' && cutout && (
          <span
            className="absolute bg-black"
            style={{
              left: '50%',
              top: px(cutout.top),
              width: px(cutout.w),
              height: px(cutout.h),
              transform: 'translateX(-50%)',
              borderRadius: phone.cutout === 'drop' ? `0 0 ${px(cutout.h)}px ${px(cutout.h)}px` : px(cutout.h / 2),
              boxShadow: phone.cutout === 'punch' ? 'inset 0 0 0 1px #1c2530' : undefined,
            }}
          />
        )}
        {/* Gesture bar */}
        {phone.gestureBar && (
          <span
            className="absolute rounded-full bg-white/80"
            style={{
              left: '50%',
              transform: 'translateX(-50%)',
              bottom: px(phone.gestureBar === 'ios' ? 8 : 6),
              width: px(phone.gestureBar === 'ios' ? 138 : 100),
              height: px(phone.gestureBar === 'ios' ? 5 : 4),
              boxShadow: '0 0 3px rgba(0,0,0,0.5)',
            }}
          />
        )}
      </div>
      {/* Home button and speaker of the SE */}
      {phone.homeButton && (
        <>
          <span
            className="absolute rounded-full"
            style={{
              left: '50%',
              bottom: px((bezel.bottom - 44) / 2),
              width: px(44),
              height: px(44),
              transform: 'translateX(-50%)',
              boxShadow: `inset 0 0 0 ${Math.max(1, px(1.5))}px rgba(255,255,255,0.28)`,
            }}
          />
          <span
            className="absolute rounded-full bg-black/70"
            style={{ left: '50%', top: px(28), width: px(54), height: px(6), transform: 'translateX(-50%)' }}
          />
        </>
      )}
    </div>
  );
}
