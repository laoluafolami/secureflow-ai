import { IconLock, IconScan, IconShield } from "../../components/icons";

/**
 * Decorative signal artwork for the authentication brand panel.
 *
 * A luminous cyan shield with a central lock, circuit traces, orbiting nodes,
 * drifting security glyphs and rising particles. Everything is CSS/SVG: no
 * canvas, no runtime loop, no dependency. The whole element is `aria-hidden`
 * because it carries no information the copy does not already state, and the
 * global `prefers-reduced-motion` rule collapses every animation.
 */

interface Particle {
  readonly left: string;
  readonly top: string;
  readonly size: number;
  readonly delay: string;
  readonly duration: string;
}

const PARTICLES: readonly Particle[] = [
  { left: "18%", top: "62%", size: 3, delay: "-1s", duration: "13s" },
  { left: "26%", top: "78%", size: 2, delay: "-6s", duration: "16s" },
  { left: "34%", top: "54%", size: 4, delay: "-3s", duration: "12s" },
  { left: "46%", top: "84%", size: 2, delay: "-9s", duration: "17s" },
  { left: "58%", top: "58%", size: 3, delay: "-4s", duration: "14s" },
  { left: "66%", top: "30%", size: 2, delay: "-11s", duration: "18s" },
  { left: "72%", top: "72%", size: 3, delay: "-7s", duration: "15s" },
  { left: "80%", top: "46%", size: 2, delay: "-2s", duration: "12s" },
  { left: "86%", top: "66%", size: 3, delay: "-8s", duration: "16s" },
  { left: "90%", top: "24%", size: 2, delay: "-5s", duration: "19s" },
  { left: "12%", top: "34%", size: 2, delay: "-10s", duration: "15s" },
  { left: "54%", top: "16%", size: 2, delay: "-13s", duration: "20s" },
];

const GLYPHS = [
  { className: "auth-signal__glyph--lock", delay: "-2s", icon: <IconLock /> },
  { className: "auth-signal__glyph--scan", delay: "-6s", icon: <IconScan /> },
  { className: "auth-signal__glyph--shield", delay: "-9s", icon: <IconShield /> },
] as const;

const SHIELD_OUTLINE =
  "M180 18 L334 74 V214 C334 304 270 368 180 402 C90 368 26 304 26 214 V74 Z";
const SHIELD_INNER =
  "M180 50 L306 96 V212 C306 288 254 340 180 370 C106 340 54 288 54 212 V96 Z";

const TRACES = [
  "M86 150 H138 V186",
  "M274 150 H222 V186",
  "M86 266 H134 V246",
  "M274 266 H226 V246",
  "M180 264 V300",
  "M180 300 H140 V322",
  "M180 300 H220 V322",
] as const;

const NODES = [
  [86, 150],
  [274, 150],
  [138, 186],
  [222, 186],
  [86, 266],
  [274, 266],
  [134, 246],
  [226, 246],
  [140, 322],
  [220, 322],
] as const;

export function AuthShield() {
  return (
    <div className="auth-signal" aria-hidden="true">
      <div className="auth-signal__streams">
        <span />
        <span />
        <span />
      </div>

      <svg
        className="auth-signal__shield"
        viewBox="0 0 360 420"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="sf-shield-stroke" x1="40" y1="20" x2="320" y2="400">
            <stop offset="0" stopColor="#d9ffff" />
            <stop offset="0.42" stopColor="#8ff9ff" />
            <stop offset="0.8" stopColor="#4cead4" />
            <stop offset="1" stopColor="#8b8cf5" />
          </linearGradient>
          <radialGradient id="sf-shield-fill" cx="50%" cy="36%" r="62%">
            <stop offset="0" stopColor="#46e0b8" stopOpacity="0.16" />
            <stop offset="0.65" stopColor="#46e0b8" stopOpacity="0.04" />
            <stop offset="1" stopColor="#04070d" stopOpacity="0" />
          </radialGradient>
          <filter id="sf-shield-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="7" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <circle className="auth-signal__orbit" cx="180" cy="210" r="176" pathLength={1} />
        <circle
          className="auth-signal__orbit auth-signal__orbit--inner"
          cx="180"
          cy="210"
          r="150"
          pathLength={1}
        />

        <path
          className="auth-signal__fill"
          d={SHIELD_INNER}
          fill="url(#sf-shield-fill)"
          stroke="none"
        />
        <path
          className="auth-signal__outline"
          d={SHIELD_OUTLINE}
          pathLength={1}
          stroke="url(#sf-shield-stroke)"
          filter="url(#sf-shield-glow)"
        />
        <path
          className="auth-signal__plate"
          d={SHIELD_INNER}
          pathLength={1}
          stroke="url(#sf-shield-stroke)"
        />

        <g className="auth-signal__traces">
          {TRACES.map((d, index) => (
            <path
              key={d}
              className={`auth-signal__trace auth-signal__trace--${index + 1}`}
              d={d}
              pathLength={1}
            />
          ))}
          {NODES.map(([cx, cy]) => (
            <circle key={`${cx}-${cy}`} className="auth-signal__node" cx={cx} cy={cy} r="3" />
          ))}
        </g>

        <g className="auth-signal__lock">
          <path className="auth-signal__shackle" d="M160 216 V200 a20 20 0 0 1 40 0 V216" />
          <rect
            className="auth-signal__lock-body"
            x="146"
            y="214"
            width="68"
            height="52"
            rx="12"
          />
          <circle className="auth-signal__keyhole" cx="180" cy="235" r="6" />
          <path className="auth-signal__keyhole" d="M180 241 V252" />
        </g>

        <g className="auth-signal__satellites">
          <circle cx="180" cy="34" r="4" className="auth-signal__satellite" />
          <circle cx="338" cy="286" r="3.5" className="auth-signal__satellite" />
          <circle cx="22" cy="286" r="3.5" className="auth-signal__satellite" />
        </g>
      </svg>

      <div className="auth-signal__particles">
        {PARTICLES.map((particle) => (
          <span
            key={`${particle.left}-${particle.top}`}
            style={{
              left: particle.left,
              top: particle.top,
              width: particle.size,
              height: particle.size,
              animationDelay: particle.delay,
              animationDuration: particle.duration,
            }}
          />
        ))}
      </div>

      <div className="auth-signal__glyphs">
        {GLYPHS.map((glyph) => (
          <span
            key={glyph.className}
            className={`auth-signal__glyph ${glyph.className}`}
            style={{ animationDelay: glyph.delay }}
          >
            {glyph.icon}
          </span>
        ))}
      </div>
    </div>
  );
}
