import React from "react";
import { AbsoluteFill, Img, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";

const FPS = 30;
const PAPER = "#F6F3EC";
const INK = "#1A1A1A";
const ACCENT = "#D9480F";
const SERIF = "Georgia, 'Iowan Old Style', serif";
const SANS = "-apple-system, 'Segoe UI', Inter, sans-serif";
const XFADE = 6; // 200ms crossfade at 30fps

export const TOTAL_FRAMES = 88 * FPS;

type Scene = { from: number; to: number; node: React.ReactNode };

// every scene fades in over the last 200ms of the previous one (an overlapping 200ms crossfade)
const Fade: React.FC<{ dur: number; first?: boolean; children: React.ReactNode }> = ({ dur, first, children }) => {
  const f = useCurrentFrame();
  const opacity = first ? 1 : interpolate(f, [0, XFADE], [0, 1], { extrapolateRight: "clamp" });
  return <AbsoluteFill style={{ opacity, background: PAPER }}>{children}</AbsoluteFill>;
};

const Dots: React.FC = () => (
  <AbsoluteFill style={{ backgroundImage: "radial-gradient(circle, #D9D3C4 1.5px, transparent 1.8px)", backgroundSize: "28px 28px", opacity: 0.6 }} />
);

const TitleCard: React.FC = () => (
  <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", textAlign: "center" }}>
    <Dots />
    <div style={{ fontFamily: SERIF, fontSize: 150, fontWeight: 700, color: INK, letterSpacing: -2 }}>Launch Receipts</div>
    <div style={{ fontFamily: SERIF, fontSize: 64, color: ACCENT, marginTop: 24 }}>AI research you can check.</div>
    <div style={{ fontFamily: SANS, fontSize: 30, color: "#6B6760", marginTop: 80 }}>RTY Buildathon #2 · Track 02 Research · roadtoycmu</div>
  </AbsoluteFill>
);

const TextCard: React.FC<{ text: string; size?: number }> = ({ text, size = 64 }) => {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, 9], [0, 1], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: "0 220px" }}>
      <Dots />
      <div style={{ fontFamily: SERIF, fontSize: size, lineHeight: 1.3, color: INK, textAlign: "center", opacity: o, borderTop: `4px solid ${ACCENT}`, paddingTop: 48 }}>{text}</div>
    </AbsoluteFill>
  );
};

// a screenshot in a framed card with a slow 1.0 -> 1.06 zoom toward (ox, oy) percent, plus a caption bar
const Shot: React.FC<{ file: string; dur: number; ox: number; oy: number; caption: string }> = ({ file, dur, ox, oy, caption }) => {
  const f = useCurrentFrame();
  const scale = interpolate(f, [0, dur], [1.0, 1.06], { extrapolateRight: "clamp" });
  const cap = interpolate(f, [0, 9], [0, 1], { extrapolateRight: "clamp" }); // 300ms fade in
  const CARD_H = 730;
  const CARD_W = Math.round(CARD_H * (2940 / 1846));
  return (
    <AbsoluteFill>
      <Dots />
      <div style={{ position: "absolute", top: 44, left: (1920 - CARD_W) / 2, width: CARD_W, height: CARD_H, borderRadius: 12, overflow: "hidden", background: "#fff", boxShadow: "0 24px 60px rgba(26,26,26,0.22), 0 2px 6px rgba(26,26,26,0.12)", border: "1px solid #E3DED3" }}>
        <Img src={staticFile(file)} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${scale})`, transformOrigin: `${ox}% ${oy}%` }} />
      </div>
      <div style={{ position: "absolute", left: 110, right: 110, bottom: 36, minHeight: 120, background: "#FFFFFF", borderRadius: 10, border: "1px solid #E3DED3", boxShadow: "0 10px 30px rgba(26,26,26,0.14)", padding: "22px 36px", display: "flex", alignItems: "center", opacity: cap }}>
        <div style={{ fontFamily: SERIF, fontSize: 44, lineHeight: 1.22, color: INK }}>{caption}</div>
      </div>
    </AbsoluteFill>
  );
};

const EndCard: React.FC = () => {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, 9], [0, 1], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", textAlign: "center", padding: "0 200px" }}>
      <Dots />
      <div style={{ opacity: o }}>
        <div style={{ fontFamily: SERIF, fontSize: 70, lineHeight: 1.25, color: INK, fontWeight: 700 }}>The model is the engine. The harness decides how far you can trust it.</div>
        <div style={{ fontFamily: SANS, fontSize: 44, color: ACCENT, marginTop: 70 }}>syllable-kappa.vercel.app</div>
        <div style={{ fontFamily: SANS, fontSize: 34, color: "#6B6760", marginTop: 18 }}>github.com/akshatagarwal7dec-svg/syllable</div>
      </div>
    </AbsoluteFill>
  );
};

const s = (sec: number) => Math.round(sec * FPS);

// shot2 is the questions screen; shot3 is the same screen with answers chosen and the "Run research" button;
// by creation order shot5 is the evidence map and shot6 is the receipts view, so scenes 6 and 7 use them accordingly
const scenes = (): Scene[] => {
  const shot = (from: number, to: number, file: string, ox: number, oy: number, caption: string): Scene => ({
    from: s(from),
    to: s(to),
    node: <Shot file={file} dur={s(to) - s(from)} ox={ox} oy={oy} caption={caption} />,
  });
  return [
    { from: s(0), to: s(6), node: <TitleCard /> },
    { from: s(6), to: s(14), node: <TextCard text="AI answers sound confident. But you can't tell facts from opinions, where a claim came from, or when it stops being true." /> },
    shot(14, 19, "shot1.png", 50, 40, "One box. The harness reads your intent and asks only what's missing."),
    shot(19, 24, "shot2.png", 50, 55, "One box. The harness reads your intent and asks only what's missing."),
    shot(24, 30, "shot3.png", 40, 92, "It asks a human before spending money."),
    shot(30, 42, "shot4.png", 62, 32, "A real run: 88 findings, 65 verified, 46 web searches. Verdict: WAIT. It says what it couldn't find instead of guessing."),
    shot(42, 56, "shot6.png", 50, 40, "Every claim carries a receipt: the exact quote returned by the search API, not written by the model. Each answer says when it holds and when it breaks. A devil's advocate argues against it."),
    shot(56, 64, "shot5.png", 35, 50, "The evidence map flags load-bearing sources: findings that rest on a single source."),
    shot(64, 72, "shot7.png", 50, 55, "The harness: scope, coverage check, research, ledger, check, devil's advocate, repair, score, verdict. Orchestrated in code, not one prompt."),
    shot(72, 82, "shot8.png", 30, 55, "Bias test v1 failed: it measured wording, not bias. We fixed the test and added an identity firewall. v2 passes: same segments, same Rs 499 price for every founder identity."),
    { from: s(82), to: s(88), node: <EndCard /> },
  ];
};

export const Demo: React.FC = () => (
  <AbsoluteFill style={{ background: PAPER }}>
    {scenes().map((sc, i) => {
      const start = i === 0 ? sc.from : sc.from - XFADE; // start 200ms early so it crossfades over the previous scene
      return (
        <Sequence key={i} from={start} durationInFrames={sc.to - start}>
          <Fade dur={sc.to - sc.from} first={i === 0}>{sc.node}</Fade>
        </Sequence>
      );
    })}
  </AbsoluteFill>
);
