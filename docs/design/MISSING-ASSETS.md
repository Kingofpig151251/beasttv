# Missing UI Assets

Based on the existing design blueprints (`01-home-blueprint.jpg` ~ `06-ui-components-sheet.png`), the following transparent-background assets are still missing for the web and TV editions:

| File | Target Path | Purpose | Specs |
|---|---|---|---|
| `logo-beasttv.webp` | `art/ui/logo-beasttv.webp` | Home screen 3D golden marquee logo ("百獸台 / PARTY CHARADES") with cat ears | Transparent background, centered, crisp edges, ~1024px wide |
| `trophy-crown.webp` | `art/ui/trophy-crown.webp` | Final results screen golden trophy cup + "冠軍誕生 / FINAL RESULTS" banner above the podium | Transparent background, centered, crisp edges, ~1024px wide |
| `btn-orb-glass.webp` | `art/ui/btn-orb-glass.webp` | Translucent glass circular icon button base (blank interior for SVG overlay) | Transparent background, square 256×256 |

Already present in `06-ui-components-sheet.png` (no need to regenerate, just ensure sliced transparent WebPs are placed under `art/ui/` if not yet split):
- `podium-1st.webp`, `podium-2nd.webp`, `podium-3rd.webp`
- `btn-gold.webp`, `btn-red.webp`, `btn-amber.webp`, `btn-green.webp`, `btn-glass.webp`
- `btn-blue-orb.webp`, `timer-ring-bezel.webp`, `console-frame.webp`
