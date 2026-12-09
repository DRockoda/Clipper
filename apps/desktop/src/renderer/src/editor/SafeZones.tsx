import type { SafeZone } from '@clipper/core';
import {
  Bookmark,
  Camera,
  Clapperboard,
  CircleUserRound,
  Disc3,
  Ellipsis,
  Forward,
  Heart,
  House,
  Inbox,
  MessageCircle,
  Music2,
  Plus,
  PlaySquare,
  Repeat2,
  Search,
  Send,
  ThumbsDown,
  ThumbsUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';

/**
 * What a viewer sees laid over the video. For the platforms the app knows (TikTok, Instagram Reels, YouTube Shorts) this
 * is a stand-in of that app's screen: the tabs along the top, the like / comment / share column, the name and caption
 * and the bar along the bottom, drawn with the icons and sample words so it is easy to judge where text can go. There
 * are no plain shaded boxes: a zone the app has no stand-in for shows nothing (and is not offered, see `hasSafeZoneLook`).
 */
/**
 * `screen` lays the stand-in out on a whole phone screen of any height (the preview window): the icons keep their size,
 * the top rows sit under the status bar and the bottom bar above the gesture area, all in the same pixels as `width`.
 */
export interface PhoneScreen {
  width: number;
  height: number;
  top: number;
  bottom: number;
}

export function SafeZones({ zone, width, screen }: { zone: SafeZone; width: number; height?: number; screen?: PhoneScreen }) {
  const mock = zoneLook(zone);
  if (!mock) return null;
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      data-safe-zone={zone.id}
      data-safe-zone-mock={mock ? zone.id : undefined}
    >
      <Mock zone={zone} width={width} look={mock} screen={screen} />
    </div>
  );
}

const zoneLook = (zone: SafeZone): Look | null => (zone.regions.length >= 4 && MOCKS[zone.id] ? MOCKS[zone.id]! : null);

/** Whether the app has a stand-in screen (icons and sample words) for this zone; only those are offered. */
export const hasSafeZoneLook = (zone: SafeZone): boolean => zoneLook(zone) !== null;

// ---------------------------------------------------------------------------------------------
// The stand-in screens
// ---------------------------------------------------------------------------------------------

interface Look {
  /** Heading tabs / title along the top. */
  top: (u: Unit) => ReactNode;
  /** The column of buttons down the right edge (bottom aligned). */
  rail: (u: Unit) => ReactNode;
  /** Name, caption and sound at the bottom left. */
  caption: (u: Unit) => ReactNode;
  /** The bar along the very bottom. */
  nav: (u: Unit) => ReactNode;
}

/** Sizes that follow the width of the preview, so the stand-in looks the same at any size. */
interface Unit {
  /** One percent of the frame width, in pixels. */
  px: number;
  icon: (Icon: LucideIcon, scale?: number, fill?: boolean) => ReactNode;
}

const SHADOW: CSSProperties = { filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.55))' };

function Mock({ zone, width, look, screen }: { zone: SafeZone; width: number; look: Look; screen?: PhoneScreen }) {
  const [topR, railR, capR, navR] = zone.regions as [Region, Region, Region, Region];
  const pc = (v: number): string => `${v * 100}%`;
  const px = width / 100;
  const u: Unit = {
    px,
    icon: (Icon, scale = 1, fill = false) => (
      <Icon size={Math.max(8, px * 6.4 * scale)} strokeWidth={1.9} fill={fill ? 'currentColor' : 'none'} />
    ),
  };
  const box = (r: Region): CSSProperties => ({ left: pc(r.x), top: pc(r.y), width: pc(r.w), height: pc(r.h) });
  // On a phone screen the rows keep the size they have on a 9:16 frame of that width and hug the top or the bottom.
  const ref = screen ? (screen.width * 16) / 9 : 0;
  const place = (r: Region, edge: 'top' | 'bottom'): CSSProperties =>
    !screen
      ? box(r)
      : {
          left: r.x * screen.width,
          width: r.w * screen.width,
          height: r.h * ref,
          ...(edge === 'top' ? { top: screen.top + r.y * ref } : { bottom: screen.bottom + (1 - r.y - r.h) * ref }),
        };
  const navBox: CSSProperties = screen
    ? { left: 0, width: screen.width, bottom: 0, height: navR.h * ref + screen.bottom, paddingBottom: screen.bottom }
    : box(navR);
  return (
    <div className="absolute inset-0 text-white" style={{ fontSize: Math.max(7, px * 3.1), lineHeight: 1.25 }}>
      {/* The feed darkens a little behind the writing, as the real apps do. */}
      <div
        className="absolute inset-x-0 bottom-0"
        style={
          screen
            ? {
                top: 'auto',
                height: screen.bottom + (1 - capR.y + 0.08) * ref,
                background: 'linear-gradient(transparent, rgba(0,0,0,0.5))',
              }
            : { top: pc(capR.y - 0.08), background: 'linear-gradient(transparent, rgba(0,0,0,0.5))' }
        }
      />
      <div
        className="absolute inset-x-0 top-0"
        style={{
          height: screen ? screen.top + (topR.y + topR.h + 0.06) * ref : pc(topR.h + 0.06),
          background: 'linear-gradient(rgba(0,0,0,0.32), transparent)',
        }}
      />
      <div className="absolute flex items-center justify-center" style={{ ...place(topR, 'top'), ...SHADOW }}>
        {look.top(u)}
      </div>
      <div className="absolute flex flex-col items-center justify-end" style={{ ...place(railR, 'bottom'), gap: px * 2.4, ...SHADOW }}>
        {look.rail(u)}
      </div>
      <div
        className="absolute flex flex-col justify-end"
        style={{ ...place(capR, 'bottom'), padding: `0 ${px * 3}px ${px * 1.5}px`, gap: px * 1, ...SHADOW }}
      >
        {look.caption(u)}
      </div>
      <div className="absolute flex items-center justify-around bg-black/75" style={navBox}>
        {look.nav(u)}
      </div>
    </div>
  );
}

type Region = SafeZone['regions'][number];

/** An icon over a small count or word. */
function Action({ u, icon, label, fill }: { u: Unit; icon: LucideIcon; label: string; fill?: boolean }) {
  return (
    <div className="flex flex-col items-center" style={{ gap: u.px * 0.3 }}>
      {u.icon(icon, 1.15, fill)}
      <span className="font-semibold" style={{ fontSize: '0.82em' }}>
        {label}
      </span>
    </div>
  );
}

function Avatar({ u, badge }: { u: Unit; badge?: boolean }) {
  const s = u.px * 7.4;
  return (
    <div className="relative" style={{ width: s, height: s, marginBottom: badge ? u.px * 1.4 : 0 }}>
      <div className="size-full rounded-full border-2 border-white bg-gradient-to-br from-zinc-300 to-zinc-500" />
      {badge && (
        <div
          className="absolute left-1/2 grid -translate-x-1/2 place-items-center rounded-full bg-[#fe2c55] text-white"
          style={{ width: u.px * 3.4, height: u.px * 3.4, bottom: -u.px * 1.5 }}
        >
          <Plus size={u.px * 2.4} strokeWidth={3} />
        </div>
      )}
    </div>
  );
}

/** A tab on the bottom bar: icon and word. */
function NavItem({ u, icon, label, active }: { u: Unit; icon: LucideIcon; label?: string; active?: boolean }) {
  return (
    <div className={`flex flex-col items-center ${active ? 'text-white' : 'text-white/65'}`} style={{ gap: u.px * 0.2 }}>
      {u.icon(icon, 0.95, false)}
      {label && <span style={{ fontSize: '0.78em' }}>{label}</span>}
    </div>
  );
}

function SoundLine({ u, text }: { u: Unit; text: string }) {
  return (
    <div className="flex items-center" style={{ gap: u.px * 1.2 }}>
      <Music2 size={Math.max(7, u.px * 3.2)} />
      <span className="truncate" style={{ fontSize: '0.92em' }}>
        {text}
      </span>
    </div>
  );
}

const CAPTION = 'Your caption goes here with a few words and #hashtags';

const MOCKS: Record<string, Look> = {
  tiktok: {
    top: (u) => (
      <div className="flex w-full items-center justify-center" style={{ gap: u.px * 4 }}>
        <span className="text-white/70">Following</span>
        <span className="relative font-bold">
          For You
          <span className="absolute inset-x-1/4 -bottom-0.5 h-0.5 rounded bg-white" />
        </span>
        <span className="absolute" style={{ right: u.px * 3 }}>
          {u.icon(Search, 0.85)}
        </span>
      </div>
    ),
    rail: (u) => (
      <>
        <Avatar u={u} badge />
        <Action u={u} icon={Heart} label="128K" fill />
        <Action u={u} icon={MessageCircle} label="1,203" fill />
        <Action u={u} icon={Bookmark} label="8,412" fill />
        <Action u={u} icon={Forward} label="2.4K" fill />
        <div
          className="grid place-items-center rounded-full bg-zinc-800 ring-4 ring-zinc-700"
          style={{ width: u.px * 6.4, height: u.px * 6.4 }}
        >
          <Disc3 size={u.px * 4} />
        </div>
      </>
    ),
    caption: (u) => (
      <>
        <span className="font-bold">@username</span>
        <span className="line-clamp-2 text-white/95">{CAPTION}</span>
        <SoundLine u={u} text="Original sound - username" />
      </>
    ),
    nav: (u) => (
      <>
        <NavItem u={u} icon={House} label="Home" active />
        <NavItem u={u} icon={Users} label="Friends" />
        <div className="grid place-items-center rounded-md bg-white text-black" style={{ width: u.px * 9, height: u.px * 5.8 }}>
          <Plus size={u.px * 4.2} strokeWidth={3} />
        </div>
        <NavItem u={u} icon={Inbox} label="Inbox" />
        <NavItem u={u} icon={CircleUserRound} label="Profile" />
      </>
    ),
  },
  reels: {
    top: (u) => (
      <div className="flex w-full items-center justify-between" style={{ padding: `0 ${u.px * 4}px` }}>
        <span className="font-bold" style={{ fontSize: '1.3em' }}>
          Reels
        </span>
        {u.icon(Camera, 0.95)}
      </div>
    ),
    rail: (u) => (
      <>
        <Action u={u} icon={Heart} label="45.2K" />
        <Action u={u} icon={MessageCircle} label="612" />
        <Action u={u} icon={Send} label="3,904" />
        {u.icon(Ellipsis, 1)}
        <div
          className="rounded-md border-2 border-white bg-gradient-to-br from-zinc-300 to-zinc-500"
          style={{ width: u.px * 5.4, height: u.px * 5.4 }}
        />
      </>
    ),
    caption: (u) => (
      <>
        <div className="flex items-center" style={{ gap: u.px * 2 }}>
          <div
            className="rounded-full border border-white bg-gradient-to-br from-zinc-300 to-zinc-500"
            style={{ width: u.px * 6, height: u.px * 6 }}
          />
          <span className="font-bold">username</span>
          <span className="rounded border border-white/80 font-semibold" style={{ padding: `0 ${u.px * 1.6}px`, fontSize: '0.9em' }}>
            Follow
          </span>
        </div>
        <span className="line-clamp-2 text-white/95">{CAPTION}</span>
        <SoundLine u={u} text="username · Original audio" />
      </>
    ),
    nav: (u) => (
      <>
        <NavItem u={u} icon={House} active />
        <NavItem u={u} icon={Search} />
        <NavItem u={u} icon={Plus} />
        <NavItem u={u} icon={Clapperboard} />
        <NavItem u={u} icon={CircleUserRound} />
      </>
    ),
  },
  shorts: {
    top: (u) => (
      <div className="flex w-full items-center justify-end" style={{ padding: `0 ${u.px * 4}px`, gap: u.px * 4 }}>
        {u.icon(Search, 0.9)}
        {u.icon(Camera, 0.9)}
        {u.icon(Ellipsis, 0.9)}
      </div>
    ),
    rail: (u) => (
      <>
        <Action u={u} icon={ThumbsUp} label="Like" />
        <Action u={u} icon={ThumbsDown} label="Dislike" />
        <Action u={u} icon={MessageCircle} label="1.2K" />
        <Action u={u} icon={Forward} label="Share" />
        <Action u={u} icon={Repeat2} label="Remix" />
        <div
          className="rounded-md border-2 border-white bg-gradient-to-br from-zinc-300 to-zinc-500"
          style={{ width: u.px * 5.4, height: u.px * 5.4 }}
        />
      </>
    ),
    caption: (u) => (
      <>
        <div className="flex items-center" style={{ gap: u.px * 2 }}>
          <div className="rounded-full bg-gradient-to-br from-zinc-300 to-zinc-500" style={{ width: u.px * 6, height: u.px * 6 }} />
          <span className="font-semibold">@channel</span>
          <span
            className="rounded-full bg-white font-semibold text-black"
            style={{ padding: `${u.px * 0.4}px ${u.px * 2.4}px`, fontSize: '0.9em' }}
          >
            Subscribe
          </span>
        </div>
        <span className="line-clamp-2 text-white/95">Your title goes here with a few words</span>
      </>
    ),
    nav: (u) => (
      <>
        <NavItem u={u} icon={House} label="Home" />
        <NavItem u={u} icon={Clapperboard} label="Shorts" active />
        <NavItem u={u} icon={Plus} />
        <NavItem u={u} icon={PlaySquare} label="Subscriptions" />
        <NavItem u={u} icon={CircleUserRound} label="You" />
      </>
    ),
  },
};
