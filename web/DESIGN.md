# Loot Gifts — design system

A night arcade where the currency is a paper ticket. Dark violet ground,
marigold tickets, hot-pink calls to play. Every screen follows the rules
below; when a rule and a screen disagree, fix the screen.

## 1. Principles

1. **One idea per block.** A block is an icon, a short title and one thing
   to look at or press. Everything else is secondary or goes behind (i).
2. **Numbers are the heroes.** Balances, rewards, multipliers and chances are
   the largest, boldest thing in their block, always tabular.
3. **Icons before words.** If an icon and two words say it, don't write a
   sentence.
4. **Motion means something happened.** Icons move to confirm a tap, show a
   state change or point at something ready to take. Nothing loops for decor
   except one hero per screen.

## 2. Type

Two families, nothing else.

| Family | Use | Never |
|---|---|---|
| **Unbounded** (display) | screen titles, block titles ≥ 18 px, hero numbers ≥ 24 px | below 18 px, buttons, captions |
| **Onest** (text) | everything else: text, labels, buttons, numbers < 24 px | — |

All numbers use tabular figures (`.num`).

| Token | Size / line | Weight | Family | Use |
|---|---|---|---|---|
| `t-hero` | 32 / 36 | 700 | Unbounded | the one big number of a screen |
| `t-display` | 22 / 28 | 700 | Unbounded | screen title, big card title |
| `t-title` | 17 / 22 | 700 | Onest | block title |
| `t-body` | 15 / 21 | 500 | Onest | main text, buttons |
| `t-label` | 13 / 18 | 600 | Onest | secondary text, list meta |
| `t-micro` | 12 / 16 | 700 | Onest | chips, badges, tile captions |

**Minimum size is 12 px.** No uppercase except `eyebrow` (12 px, 700,
+0.06em, muted), at most one per block and only when the title alone is
ambiguous.

## 3. Colour

| Token | Hex | Role |
|---|---|---|
| `ink` | #120f1a | page ground |
| `panel` / `panel-2` | #1c1727 / #251f33 | surfaces / wells |
| `line` | #342b47 | hairlines |
| `fg` / `muted` | #f5f0ff / #9d93b5 | text / secondary text |
| `ticket` | #ffc547 | the currency; primary "take" action |
| `hot` | #ff5c7a | play, invite, live |
| `win` | #4be3a0 | credited, won, done |
| `gram` | #6aa8ff | GRAM prices |

Text on colour: `ticket-ink` on ticket, white on hot. Muted text never
below 13 px.

## 4. Space and shape

4-point grid: 4 · 8 · 12 · 16 · 20 · 24. Blocks are 16 px padded, 20 px
apart, 12 px between rows inside. Radii: block 20, control 14, tile 12,
chip full.

## 5. Icons

**Phosphor**, one source, through `src/icons.tsx` only.

- Weight **duotone** by default (outline + 20 % fill layer), **fill** for the
  active/selected state. Never mix with emoji or text glyphs (♠ ✦ ✓ 💣).
- Sizes: 16 (inline with text), 20 (buttons, lists), 24 (tab bar, block
  badges), 40+ (heroes).
- Colour is `currentColor`; the badge behind a block icon is the block's
  accent at 14 % on a 40 px, 12-radius tile.

### Motion vocabulary

| Class | What | When |
|---|---|---|
| `ic-pop` | scale .7 → 1.15 → 1, 360 ms | tab becomes active, item selected |
| `ic-tap` | scale .86 on press | every icon button |
| `ic-wiggle` | ±12° shake, 600 ms, repeats every 2.4 s | something is ready to take (bonus, pending share) |
| `ic-bob` | ±3 px float, 2.8 s loop | the one hero icon of a screen |
| `ic-spin` | 360°, 900 ms loop | waiting on the network |
| `ic-draw` | stroke draws in, 500 ms | success check marks |

All durations ≤ 600 ms for one-shot motion; everything stops under
`prefers-reduced-motion`.

## 6. Copy

- Title ≤ 3 words. Button = verb + amount ("Забрать +5").
- At most **one** helper line per block, ≤ 60 characters, `t-label` muted.
  Rules and explanations go into an (i) sheet.
- Numbers over words: "0 / 30", not "сегодня просмотрено 0 из 30".
- No "→", "✓", "•" decorations in text; use icons.

## 7. Components (`src/ui.tsx`)

`Block` (panel + header slot) · `BlockHeader` (icon badge, title, right
slot) · `Button` (primary ticket / play hot / quiet) · `Chip` · `Stat`
(number over label) · `InfoButton` + `Sheet` for rules.
