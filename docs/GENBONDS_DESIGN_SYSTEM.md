# GenBonds design system (v4)

## Brand tokens (unchanged from v3, exact)
`--plate #0e1418`, `--plate-2 #141c21`, `--plate-3 #1b252b`, `--bone #ece6d8`, `--bone-2 #a8b0ad`, `--bone-3 #6f7a79` (decorative only, never text), `--brass #c08f45`, `--claim #c4515f`, `--clean #5fa391`, `--edge #2a363c`. Tints and chip colours are derived with `color-mix` from these; no new hues.

## Type
Instrument Serif for display/reading numerals, system sans for UI, tabular-nums for money. Scale: reading `clamp(60px,12vw,152px)`, display `clamp(24px,3.2vw,34px)`, lead 18, body 16, small 14, fine 12.5. Measure 60ch. Web fonts load from Google Fonts with Georgia/system fallback.

## Principles
- One bold element per view (the price-of-trust instrument); everything else is quiet.
- Meaning never by colour alone: states carry text labels.
- No eyebrow labels, no decorative gradients, no card-in-card.
- Money is shown in ETH with full precision available; "claimable" is never "received" (D13).
- Fixture data is disclosed in a persistent envbar.

## Motion
Ease-out, 120–200 ms, press feedback on controls, `prefers-reduced-motion` removes transforms and transitions.

## Accessibility
Skip link, landmarks (one `<main>` inside `#app` container, sr-only h1), visible `:focus-visible`, `aria-live` for status, semantic tables/lists, text contrast ≥ 4.5:1 on body text (axe verified, light and dark).

## Components
Instrument, bond table, status chip, terms block (`.terms`, `.terms--full`), persona select, envbar, flow list, form fields with inline errors.
