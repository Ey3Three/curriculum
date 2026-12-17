# i3 Curriculum Development Map (`Ey3Three/curriculum`)

Editable, Notion-embeddable curriculum planning map for the i3 teaching method, hosted on GitHub Pages at `https://ey3three.github.io/curriculum/`.

## What It Syncs with Notion
- **i3 Curriculum Map database** (`7a78dc66-8964-4bf5-a892-a3a0015a0e8c`) — two-way sync for Objectives, Monthly & Weekly focal points, Standing Principles, and Open Questions (including creating newly added rows and archiving removed items).
- **Brand Doctrine** (`3141a06a2e154c888cf9e43c92bf9c44`) — pulls the four ranked **Core values**.
- **All 6 Sequence Pages** — pulls live headings, callouts, toggles, checklists, bullet lists, and tables right into each Month panel:
  1. `1. Feet — Medial and Lateral Hip Strength` (`653f174e41154023a4171b86b81ee9a9`)
  2. `2. Pelvis — Anterior and Posterior Hip Strength` (`74987eaad3504a6db1a4d3481ce39c96`)
  3. `3. Spine — Posterior Core Strength` (`317c7b09787243da95948a90072bcf54`)
  4. `4. Spine — Anterior Core Strength` (`1bc9dd86370a49488b2881e0dbb3a0a2`)
  5. `5. Spine — Lateral and Rotational Core Strength` (`b1272afc90d4412b958de83d8dfd96c5`)
  6. `6. Upper Arms — Shoulder Strength` (`4d26b145eaa14d50b119313ed7ddefba`)

## Embed URL Options
Drop this into Notion with `/embed`:
- Full embed: `https://ey3three.github.io/curriculum/?embed=1`
- Compact dark mode starting on Month 5: `https://ey3three.github.io/curriculum/?embed=1&compact=1&theme=dark&month=5`
- Start in Edit Mode: `https://ey3three.github.io/curriculum/?embed=1&edit=1`

## Setup Checklist
1. **GitHub Actions Secrets** (in `Ey3Three/curriculum` → Settings → Secrets and variables → Actions):
   - `NOTION_TOKEN` — your Notion internal integration token
   - `GIST_TOKEN` — your GitHub token with `gist` scope
2. **Notion Connections** (`••• → Connections` on each page/database in Notion):
   - Connect your Notion integration to:
     - **i3 Curriculum Map** database
     - **Brand Doctrine** page
     - All **6 Sequence pages**
3. **Browser Sync (Zero Setup):** Because this runs on `ey3three.github.io`, it automatically detects the Gist token already saved by `focus`, `Tracker`, `macros`, or `study` (and shares `ey3three.actions.v1` for on-demand **Sync Notion**).
