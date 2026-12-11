import { isFramed, itemEnd, MASK_SHAPES, tracksOfKind, type MaskShape, type Short, type VideoItem } from '@clipper/core';
import { cn, IconButton, Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@clipper/ui';
import { Circle, Lasso, Pentagon, PenTool, Shapes, Square, SquareRoundCorner, VenetianMask, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { notify, select, setMode, useEditor } from '../../state/editor';
import { armMaskTool, selectedVideo, useMaskUi } from '../../state/masks';
import { shortTime } from '../../state/playback';
import { SHAPE_PICKS, useShapeTool, type ShapePick } from '../shape-tool';

/**
 * The two drawing tools of the timeline's bar: shapes and masks. A click takes the one used last; holding the button, or a
 * right click, shows the others.
 */

const HOLD_MS = 350;

export const MASK_ICONS: Record<MaskShape, LucideIcon> = {
  rect: Square,
  roundrect: SquareRoundCorner,
  ellipse: Circle,
  polygon: Pentagon,
  pen: PenTool,
  lasso: Lasso,
};

function HoldButton({
  label,
  hint,
  active,
  icon,
  onClick,
  children,
}: {
  label: string;
  hint: string;
  active: boolean;
  icon: ReactNode;
  onClick: () => void;
  /** The entries of the list that holding shows. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const held = useRef(false);
  const stop = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <span className="relative inline-flex">
        <MenuTrigger asChild>
          <span aria-hidden tabIndex={-1} className="pointer-events-none absolute inset-0" />
        </MenuTrigger>
        <IconButton
          label={`${hint} (hold or right-click for more)`}
          aria-label={label}
          aria-haspopup="menu"
          size="sm"
          active={active}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            held.current = false;
            stop();
            timer.current = window.setTimeout(() => {
              held.current = true;
              setOpen(true);
            }, HOLD_MS);
          }}
          onPointerUp={stop}
          onPointerLeave={stop}
          onClick={() => {
            if (!held.current) onClick();
            held.current = false;
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            stop();
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            setOpen(true);
          }}
        >
          {icon}
        </IconButton>
        {/* The small corner that says there is more behind the button. */}
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute right-0.5 bottom-0.5 size-0 border-b-[5px] border-l-[5px] border-l-transparent',
            active ? 'border-b-on-primary' : 'border-b-subtle',
          )}
        />
      </span>
      <MenuContent align="start">{children}</MenuContent>
    </Menu>
  );
}

export function DrawTools({ short }: { short: Short }) {
  const mode = useEditor((s) => s.mode);
  const pick = useShapeTool((s) => s.pick);
  const maskTool = useMaskUi((s) => s.tool);
  const [lastShape, setLastShape] = useState<ShapePick>(SHAPE_PICKS[0]!);
  const [lastMask, setLastMask] = useState<MaskShape>('rect');

  // Shapes are drawn on the short, so watching a source clip puts the tool down.
  useEffect(() => {
    if (mode === 'source') useShapeTool.setState({ pick: null });
  }, [mode]);

  const drawShape = (shape: ShapePick): void => {
    setLastShape(shape);
    armMaskTool(null);
    setMode('timeline');
    useShapeTool.setState({ pick: shape });
  };

  /** Arms a mask tool on the selected video, or else the video under the playhead. */
  const drawMask = (shape: MaskShape): void => {
    setLastMask(shape);
    useShapeTool.setState({ pick: null });
    setMode('timeline');
    let clip: VideoItem | null = selectedVideo(short, useEditor.getState().selection);
    if (!clip) {
      const at = shortTime(short.id);
      // The layers from the top one down.
      for (const { track } of [...tracksOfKind(short, 'video')].reverse()) {
        const found = track.items.find((i): i is VideoItem => i.type === 'video' && at >= i.start && at < itemEnd(i));
        if (found && !track.locked && !track.hidden) {
          clip = found;
          break;
        }
      }
      if (clip) select([clip.id]);
    }
    if (!clip) return notify('Select a video clip first, then draw the mask on it.', 'error');
    if (clip.layout || (isFramed(short) && clip.slotId)) return notify('Masks work on a video without a layout or preset window.', 'error');
    armMaskTool(shape);
  };

  const MaskIcon = maskTool ? MASK_ICONS[maskTool] : VenetianMask;

  return (
    <>
      <span data-shape-tool className="inline-flex">
        <HoldButton
          label="Add a shape"
          hint={pick ? `Drag on the preview to draw: ${pick.label}. Click to stop` : `Draw a shape: ${lastShape.label}`}
          active={!!pick}
          icon={pick ? <pick.icon size={15} /> : <Shapes size={15} />}
          onClick={() => (pick ? useShapeTool.setState({ pick: null }) : drawShape(lastShape))}
        >
          <MenuLabel>Shapes</MenuLabel>
          <div className="grid grid-cols-2 gap-x-1">
            {SHAPE_PICKS.map((s) => (
              <MenuItem key={s.id} aria-label={s.label} onSelect={() => drawShape(s)}>
                <span className="flex items-center gap-2">
                  <s.icon size={15} aria-hidden /> {s.label}
                </span>
              </MenuItem>
            ))}
          </div>
        </HoldButton>
      </span>
      <span data-mask-tool className="inline-flex">
        <HoldButton
          label="Add a mask"
          hint={maskTool ? 'Draw the mask on the preview. Click to stop' : 'Draw a mask on the selected video'}
          active={!!maskTool}
          icon={<MaskIcon size={15} />}
          onClick={() => (maskTool ? armMaskTool(null) : drawMask(lastMask))}
        >
          <MenuLabel>Mask shapes</MenuLabel>
          {MASK_SHAPES.map((m) => {
            const Icon = MASK_ICONS[m.shape];
            return (
              <MenuItem key={m.shape} aria-label={m.label} title={m.hint} onSelect={() => drawMask(m.shape)}>
                <span className="flex items-center gap-2">
                  <Icon size={15} aria-hidden /> {m.label}
                </span>
              </MenuItem>
            );
          })}
        </HoldButton>
      </span>
    </>
  );
}
