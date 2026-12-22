import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';

// One full animation (index.css), so a fast load doesn't flash a frame.
const MIN_VISIBLE_MS = 1100;
// Loading hands off between layers across commits; the grace period stops
// that restarting the animation.
const HIDE_GRACE_MS = 120;

type SplashContextValue = {
  hold: () => () => void;
};

const SplashContext = createContext<SplashContextValue | null>(null);

// Keeps the splash up while mounted; a no-op outside a SplashProvider.
export function SplashHold() {
  const ctx = useContext(SplashContext);
  useLayoutEffect(() => ctx?.hold(), [ctx]);
  return null;
}

export function SplashProvider({
  loading,
  children
}: {
  loading: boolean;
  children: React.ReactNode;
}) {
  const [holds, setHolds] = useState(0);
  const [visible, setVisible] = useState(true);
  const [mountedAt] = useState(() => Date.now());
  const [value] = useState<SplashContextValue>(() => ({
    hold: () => {
      setHolds((n) => n + 1);
      return () => setHolds((n) => n - 1);
    }
  }));

  const busy = loading || holds > 0;

  useEffect(() => {
    if (busy || !visible) {
      return;
    }
    const remaining = MIN_VISIBLE_MS - (Date.now() - mountedAt);
    const timer = setTimeout(
      () => setVisible(false),
      Math.max(remaining, HIDE_GRACE_MS)
    );
    return () => clearTimeout(timer);
  }, [busy, visible, mountedAt]);

  return (
    <SplashContext.Provider value={value}>
      {children}
      <AnimatePresence>{visible && <SplashScreen />}</AnimatePresence>
    </SplashContext.Provider>
  );
}

// The slash is painted in the page colour rather than cut out, so it can be
// animated.
const SPANS = [
  { x: 4, y: 6, width: 15, className: 'fill-current' },
  { x: 8, y: 13.5, width: 17, className: 'fill-current' },
  { x: 12, y: 21, width: 16, className: 'fill-accent' }
];

function SplashScreen() {
  return (
    <motion.div
      role="status"
      aria-label="Loading"
      className="fixed inset-0 z-100 flex items-center justify-center bg-bg-base text-text-primary"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.45, ease: [0.4, 0, 0.2, 1] }}
    >
      <motion.svg
        viewBox="0 0 32 32"
        className="size-16"
        aria-hidden
        exit={{ scale: 1.6, filter: 'blur(8px)' }}
        transition={{ duration: 0.45, ease: [0.4, 0, 0.2, 1] }}
      >
        {SPANS.map((span, i) => (
          <rect
            key={i}
            className={`splash-span ${span.className}`}
            x={span.x}
            y={span.y}
            width={span.width}
            height={5}
            rx={2.5}
            style={{ animationDelay: `${i * 0.1}s` }}
          />
        ))}
        <path
          className="splash-cut stroke-bg-base"
          d="M7 31L25 1"
          strokeWidth={3}
          pathLength={1}
        />
      </motion.svg>
    </motion.div>
  );
}
