import { formatTimecode, frameShape, hasRange, shortDuration, shortRange, type Short } from '@clipper/core';
import { IconButton, Select } from '@clipper/ui';
import { BatteryFull, Pause, Play, Signal, Wifi, X } from 'lucide-react';
import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useContent } from '../state/content';
import { getPlayer, pause, seek, setSafeZoneId, setSafeZones, togglePlay, usePlayback } from '../state/playback';
import { phoneBridge, phoneReturn, setPhonePreview, usePhonePreview } from '../state/phone-preview';
import { useEditor } from '../state/editor';
import { Segmented, useElementSize } from './common';
import { PHONES, phoneModel, type PhoneModel } from './phone-models';
import { hasSafeZoneLook, SafeZones } from './SafeZones';

const MAKERS = ['Apple', 'Samsung', 'Google'] as const;

/** The width an app's icons are sized for, in points: the same on every phone. */
const APP_WIDTH = 412;

/**
 * The Preview window: the short on a phone with the real proportions of the chosen phone, its cutout,
 * status bar and bezel, a choice of what Play covers (the part between the anchors or the whole short)
 * and the safe zones laid over the picture. It only shows: editing happens in the preview.
 */
export function PhonePreview({ short }: { short: Short | null }) {
  const deviceId = usePhonePreview((s) => s.deviceId);
  const scopeSetting = usePhonePreview((s) => s.scope);
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const safeZones = usePlayback((s) => s.safeZones);
  const safeZoneId = usePlayback((s) => s.safeZoneId);
  const allZones = useContent((s) => s.library.safeZones);
  const phone = phoneModel(deviceId);
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const portrait = !!short && short.canvas.height > short.canvas.width;
  const ranged = !!short && hasRange(short);
  const scope = ranged ? scopeSetting : 'all';
  const duration = short ? shortDuration(short) : 0;
  const bounds = short && scope === 'region' ? shortRange(short) : { start: 0, end: duration };
  const zones = short && portrait ? allZones.filter((z) => z.aspect === frameShape(short.canvas) && hasSafeZoneLook(z)) : [];
  const zone = zones.find((z) => z.id === safeZoneId) ?? zones[0] ?? null;
  const fps = short?.canvas.fps ?? { num: 30, den: 1 };

  // Opened from a short in the list: when the window goes, the editor goes back to what it was showing.
  useEffect(
    () => () => {
      const back = phoneReturn.to;
      phoneReturn.to = null;
      if (back) useEditor.setState({ mode: back.mode, activeShortId: back.shortId ?? useEditor.getState().activeShortId });
    },
    [],
  );

  const close = useCallback((): void => {
    pause();
    setPhonePreview({ open: false });
  }, []);

  // What Play covers while the window is open; the preview behind it goes back to the anchors afterwards.
  useEffect(() => {
    const player = getPlayer();
    player?.setWholeShort(scope === 'all');
    return () => player?.setWholeShort(false);
  }, [scope]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
      else if (e.key === ' ' && !(e.target as HTMLElement | null)?.closest('input, select, button')) {
        e.preventDefault();
        e.stopPropagation();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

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
      // The whole frame always shows: it fits the screen's width (or its height, for a wide short), with bars where it does not reach.
      const matchHeight = sa <= da;
      const dh = matchHeight ? h : w / sa;
      const dw = matchHeight ? h * sa : w;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
    },
    [k, phone.width, phone.height],
  );

  useEffect(() => {
    phoneBridge.sink = draw;
    phoneBridge.redraw?.();
    return () => {
      if (phoneBridge.sink === draw) phoneBridge.sink = null;
    };
  }, [draw]);

  // The app's screen (tabs, buttons, caption, bar) fills the whole phone screen, under the status bar and above the gesture area.
  // Its icons keep the size they have on a phone (the same on every model: a narrow phone is simply more crowded).
  const screenW = phone.width * k;
  const screenH = phone.height * k;
  const overlay: ReactNode =
    safeZones && zone && portrait ? (
      <SafeZones
        zone={zone}
        width={APP_WIDTH * k}
        screen={{ width: screenW, height: screenH, top: phone.inset.top * k, bottom: phone.inset.bottom * k }}
      />
    ) : null;

  const play = (): void => {
    const end = bounds.end;
    // From the start when the position is outside the part to play (or at its end).
    if (time < bounds.start - 1000 || time >= end - 10_000) seek(bounds.start);
    togglePlay();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Preview"
      data-phone-preview
    >
      <div className="flex h-[min(92vh,880px)] w-[min(960px,96vw)] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-panel">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-sm font-semibold">Preview</h2>
          <IconButton label="Close the preview (Esc)" size="sm" onClick={close}>
            <X size={15} />
          </IconButton>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col bg-pasteboard">
            <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center p-8" data-phone-box>
              {k > 0 && <Phone phone={phone} k={k} canvasRef={canvasRef} overlay={overlay} />}
            </div>
            <div className="flex items-center gap-4 border-t border-border bg-surface px-5 py-3">
              <button
                type="button"
                disabled={!short || duration === 0}
                onClick={play}
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause' : scope === 'region' ? 'Play the selected region' : 'Play'}
                data-phone-play
                className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-on-primary shadow-sm hover:brightness-95 disabled:opacity-40"
              >
                {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>
              <input
                type="range"
                className="clipper-range min-w-0 flex-1"
                aria-label="Position"
                min={bounds.start}
                max={Math.max(bounds.start + 1, bounds.end)}
                step={1000}
                value={Math.min(Math.max(time, bounds.start), bounds.end)}
                style={
                  {
                    '--fill': `${Math.round(((Math.min(Math.max(time, bounds.start), bounds.end) - bounds.start) / Math.max(1, bounds.end - bounds.start)) * 100)}%`,
                  } as CSSProperties
                }
                onChange={(e) => seek(Number(e.target.value))}
              />
              <span className="tabular font-mono text-xs whitespace-nowrap text-muted">
                {formatTimecode(Math.max(0, time - bounds.start), fps)} / {formatTimecode(Math.max(0, bounds.end - bounds.start), fps)}
              </span>
            </div>
          </div>
          <div className="flex w-[288px] shrink-0 flex-col gap-6 overflow-y-auto border-l border-border p-6 text-xs">
            <label className="block space-y-2">
              <span className="text-[11px] font-semibold tracking-wider text-subtle uppercase">Phone</span>
              <Select
                className="w-full"
                value={phone.id}
                onChange={(e) => setPhonePreview({ deviceId: e.target.value })}
                aria-label="Phone"
              >
                {MAKERS.map((maker) => (
                  <optgroup
                    key={maker}
                    label={maker === 'Apple' ? 'Apple' : maker === 'Samsung' ? 'Samsung (Android)' : 'Google (Android)'}
                  >
                    {PHONES.filter((p) => p.maker === maker).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
              <span className="block text-[11px] text-subtle">
                {phone.inches}″ · {phone.width} × {phone.height}
                {phone.maker === 'Apple' ? ' pt' : ' dp'}
                {phone.id === 'iphone-18-pro-max' ? ' (17 Pro Max screen: not out yet)' : ''}
              </span>
            </label>
            <div className="space-y-2">
              <span className="text-[11px] font-semibold tracking-wider text-subtle uppercase">Play</span>
              <Segmented<'region' | 'all'>
                value={scope}
                onChange={(v) => setPhonePreview({ scope: v })}
                options={[
                  { value: 'region', label: 'Region', title: 'Only the part between the start and end anchors', disabled: !ranged },
                  { value: 'all', label: 'Whole short', title: 'From the very start to the very end' },
                ]}
              />
              <span className="block text-[11px] text-subtle">
                {ranged
                  ? 'Region is the part between the anchors on the timeline.'
                  : 'Move the anchors on the timeline ruler to play only a region.'}
              </span>
            </div>
            <div className="space-y-2">
              <span className="text-[11px] font-semibold tracking-wider text-subtle uppercase">Safe zones</span>
              {portrait && zones.length > 0 ? (
                <>
                  <Segmented<'on' | 'off'>
                    value={safeZones ? 'on' : 'off'}
                    onChange={(v) => setSafeZones(v === 'on')}
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'on', label: 'On', title: 'Lay the app buttons and captions over the picture' },
                    ]}
                  />
                  {zones.length > 1 && zone && (
                    <Select className="w-full" value={zone.id} onChange={(e) => setSafeZoneId(e.target.value)} aria-label="Safe zones for">
                      {zones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </>
              ) : (
                <span className="block text-[11px] text-subtle">Safe zones are for tall (portrait) shorts.</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Phone({
  phone,
  k,
  canvasRef,
  overlay,
}: {
  phone: PhoneModel;
  k: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  overlay?: ReactNode;
}) {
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
        {overlay}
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
