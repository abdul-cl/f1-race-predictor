import { useRef } from "react";

import { gsap, reducedMotion, SplitText, useGSAP } from "../lib/motion";

/**
 * A display headline whose words come in at speed: each slides up and straightens out of a lean, one
 * after another, like cars coming out of a corner. It plays again whenever the words change (a new race,
 * a new grid in the Grid Lab). With "reduce motion" the words are simply there.
 *
 * The words sit in an inner span keyed by the text: splitting rewrites that span's insides, so when the
 * text changes React swaps in a fresh span instead of editing a text node the split has replaced.
 */
export function Headline({
  children,
  as: Tag = "h1",
  className = "",
  delay = 0,
}: {
  children: string;
  as?: "h1" | "h2";
  className?: string;
  /** seconds to wait before the words come in, when something else on the page goes first */
  delay?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(
    () => {
      if (!ref.current || !children.trim() || reducedMotion()) return;
      const split = SplitText.create(ref.current, {
        type: "words",
        autoSplit: true,
        onSplit: (self) => {
          const tween = gsap.from(self.words, {
            yPercent: 70,
            xPercent: -8,
            skewX: -18,
            autoAlpha: 0,
            duration: 0.85,
            ease: "power4.out",
            stagger: 0.05,
            delay,
          });
          // while the first-visit intro plays over the page, hold the words back until it clears
          if (document.documentElement.dataset.intro === "playing") {
            tween.pause(0);
            window.addEventListener("gc:intro-done", () => tween.play(0), { once: true });
          }
          return tween;
        },
      });
      return () => split.revert();
    },
    { dependencies: [children, delay], revertOnUpdate: true },
  );
  return (
    <Tag className={className}>
      <span key={children} ref={ref}>
        {children}
      </span>
    </Tag>
  );
}
