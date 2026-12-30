---
name: playwright-test-site
description: Browser-drive the built site with Playwright to load each list page and spot-check detail pages for blank data, broken images, and console or Astro errors, comparing dev against preview. Use to verify rendered pages rather than unit tests, respecting the known gaps in apps/site/AGENTS.md.
---

# Browser-testing the Site

Paths and commands are relative to `apps/site`.

## Browser MCP

Browser driving is done through the **Playwright MCP server**, declared in
`apps/site/.mcp.json`. Claude Code offers it (and asks for approval) only in a session
started in `apps/site`; `/mcp` lists it. If it reports a missing browser, run
`npx playwright install chromium`.

### Fallback: direct Playwright script

When the MCP tools are not loaded in the current session (e.g. the server was added
mid-session and can't hot-load), the same checks can be run with a throwaway Node
script. `playwright` is a pinned devDependency, so import it from the repo.
Launch through `launchBrowser()` in `scripts/screenshots/harness.ts`, which
also makes WebGL work headless; see the `screenshot-review` skill, which runs
repeatable named screenshot scenarios. Then drive the dev-server URL. This is the
method used to confirm layout bugs like the shoulder-legend overlap: navigate,
`page.evaluate` to measure `getBoundingClientRect()` for collisions, then
`element.screenshot()` the region. Sweep several viewport widths (see
"Responsive / layout regressions" below) — desktop-width Chromium hides some
flex-wrap bugs that only appear on narrow viewports.

## Workflow

### 1. Build and serve

`npm run build`, then `npm run preview` for the production build and `npm run dev` for
the dev server. Run each in the background and use the port it prints: with both up,
only one gets 4321. Stop them when done.

### 2. Test all list pages

Navigate to and verify each list page, such as:

- `/modules` - Main modules list
- `/pilot_talents` - Pilot talents list

**Note**: Check `/robots.txt` page to discover all available list pages in the site.

For each list page:

- Verify page loads without errors
- Check that content is displayed (not blank)
- Ensure there are not images that fail to render
- Verify navigation elements work
- Ensure data is populated correctly
- Get 2 IDs of items for the next step

### 3. Spot-check detail pages

For each object type, test 2 different detail pages, such as:

- `/modules/{module-id-1}`
- `/modules/{module-id-2}`

For each detail page:

- Verify page loads completely
- Check all data fields are populated
- Verify no blank cells or missing content
- Test navigation back to list pages

### 4. Watch for errors

Throughout testing, monitor for:

- **Console errors**: Check browser console for JavaScript errors
- **Astro errors**: Look for Astro build/runtime errors
- **Blank content**: Identify empty cells, missing data, or blank pages
- **Localization issues**: Ensure there's no text with default sounding translation
- **Stat embedment issues**: Ensure stats are properly displayed and formatted and not defaulting to placeholders
- **Navigation issues**: Test links and routing
- **Performance**: Note slow-loading pages or resources

### 5. Responsive / layout regressions

Some layout bugs (overlapping or clipped elements) only appear at certain viewport
widths. Desktop-width Chromium often expands `flex-flow: column wrap` containers so
they look fine, while narrow viewports let the extra columns overflow their box and
overlap or run off-screen. To catch these:

- Sweep several widths with `browser_resize` (or a new context per width): e.g.
  `1280, 1024, 768, 600, 480, 390`.
- At each width, `browser_evaluate` a script that pulls `getBoundingClientRect()`
  for the suspect elements and flags (a) any pair whose boxes intersect, and
  (b) any child whose right edge extends past its parent container's right edge.
- Screenshot the specific element (not just full-page) at the failing width for a
  clear visual.

Known example: the shoulder-profile chart legend
(`src/components/shoulder_profiles/UnifiedShoulderChart.astro`,
`/module_groups/shoulder`) uses `.legend-group-items { display:flex;
flex-direction:column; flex-wrap:wrap; max-height:4.8rem; }`. Groups with many
shoulders spill into extra columns that overflow the card on narrow viewports.

### 6. Report

Per issue: the page URL, the exact error, how to reproduce it, and a screenshot if it
is visual. Name the known gaps in `AGENTS.md` briefly, but don't count them as failures.
