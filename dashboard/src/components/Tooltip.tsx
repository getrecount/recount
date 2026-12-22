import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type Side = 'right' | 'top' | 'bottom';

const GAP = 8;
const ARROW = 5;
const PAGE_PAD = 8;

type Placement = {
  bubble: { top: number; left: number };
  arrow: { top: number; left: number; transform: string };
};

function place(anchor: DOMRect, side: Side, bubbleW: number, bubbleH: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  if (side === 'top' || side === 'bottom') {
    const centerX = anchor.left + anchor.width / 2;
    const left = Math.min(
      Math.max(centerX - bubbleW / 2, PAGE_PAD),
      vw - bubbleW - PAGE_PAD
    );
    const top =
      side === 'top'
        ? anchor.top - GAP - ARROW - bubbleH
        : anchor.bottom + GAP + ARROW;
    const arrowLeft = Math.min(
      Math.max(centerX, left + 10),
      left + bubbleW - 10
    );
    return {
      bubble: { top, left },
      arrow: {
        top: side === 'top' ? anchor.top - GAP - ARROW : anchor.bottom + GAP,
        left: arrowLeft,
        transform: 'translateX(-50%)'
      }
    };
  }

  const centerY = anchor.top + anchor.height / 2;
  const top = Math.min(
    Math.max(centerY - bubbleH / 2, PAGE_PAD),
    vh - bubbleH - PAGE_PAD
  );
  const left = anchor.right + GAP + ARROW;
  const arrowTop = Math.min(Math.max(centerY, top + 10), top + bubbleH - 10);
  return {
    bubble: { top, left },
    arrow: {
      top: arrowTop,
      left: anchor.right + GAP,
      transform: 'translateY(-50%)'
    }
  };
}

export function Tooltip({
  label,
  description,
  side = 'right',
  children,
  className = ''
}: {
  label: string;
  description?: string;
  side?: Side;
  children: React.ReactNode;
  className?: string;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [visible, setVisible] = useState(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);

  const onEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    setAnchor(e.currentTarget.getBoundingClientRect());
    requestAnimationFrame(() => setVisible(true));
  };

  const onLeave = () => {
    setVisible(false);
    setTimeout(() => {
      setAnchor(null);
      setPlacement(null);
    }, 150);
  };

  useLayoutEffect(() => {
    if (!anchor || !bubbleRef.current) {
      return;
    }
    const rect = bubbleRef.current.getBoundingClientRect();
    setPlacement(place(anchor, side, rect.width, rect.height));
  }, [anchor, side]);

  const bubblePos = placement?.bubble ?? {
    top: anchor ? anchor.top : 0,
    left: anchor ? anchor.right : 0
  };

  return (
    <div className={className} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {children}
      {anchor &&
        createPortal(
          <>
            {placement && (
              <div
                style={{
                  top: placement.arrow.top,
                  left: placement.arrow.left,
                  transform: placement.arrow.transform
                }}
                className={`pointer-events-none fixed z-[200] h-0 w-0 shrink-0 transition-opacity duration-150 ${visible ? 'opacity-100' : 'opacity-0'}`}
              >
                {side === 'top' ? (
                  <div
                    style={{
                      borderLeft: '5px solid transparent',
                      borderRight: '5px solid transparent',
                      borderTop: '5px solid black'
                    }}
                  />
                ) : side === 'bottom' ? (
                  <div
                    style={{
                      borderLeft: '5px solid transparent',
                      borderRight: '5px solid transparent',
                      borderBottom: '5px solid black'
                    }}
                  />
                ) : (
                  <div
                    style={{
                      borderTop: '5px solid transparent',
                      borderBottom: '5px solid transparent',
                      borderRight: '5px solid black'
                    }}
                  />
                )}
              </div>
            )}
            <div
              ref={bubbleRef}
              style={{ top: bubblePos.top, left: bubblePos.left }}
              className={`pointer-events-none fixed z-[200] rounded-control bg-black px-2.5 py-1.5 text-xs font-medium text-white shadow-md transition-opacity duration-150 ${visible ? 'opacity-100' : 'opacity-0'} ${description ? 'max-w-56' : 'whitespace-nowrap'}`}
            >
              <div>{label}</div>
              {description && (
                <div className="mt-0.5 whitespace-pre-line font-normal text-white/70">
                  {description}
                </div>
              )}
            </div>
          </>,
          document.body
        )}
    </div>
  );
}
