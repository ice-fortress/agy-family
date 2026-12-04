import { formatPendingWindow } from '../../core/src/quota-display.mjs';
// Cursor DESIGN.md-inspired single-screen console & 2-pane settings workspace for agy-family.
// Tokens from https://getdesign.md/cursor/design-md:
// - Warm cream canvas (#f7f7f4), pure white hairline cards (#ffffff, 1px #e6e5e0, 0 drop shadow), IDE sub-panes (#fafaf7)
// - Warm near-black ink (#26251e) with weight-400 editorial display numbers + JetBrains Mono on all numeric/code surfaces
// - Single brand voltage: Cursor Orange (#f54e00, active #d04200) reserved strictly for primary CTAs & brand mark
// - Signature AI-timeline pastel palette (#dfa88f, #9fc9a2, #9fbbe0, #c0a8dd, #c08532) scoped to telemetry visualizations
// - Engineered to fit 1920x1080 (viewport ~940-1080px) in one single glanceable screen without page scrolling.

export const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">' +
  '<rect x="0.75" y="0.75" width="30.5" height="30.5" rx="7.5" fill="#26251e" stroke="#454339" stroke-width="1.5"/>' +
  '<path d="M9.2 22.8L16 8.2L22.8 22.8" stroke="#f7f7f4" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="16" cy="20.4" r="2.7" fill="#f54e00"/>' +
  '</svg>';

const FAVICON_DATA_URI = 'data:image/svg+xml,' + encodeURIComponent(FAVICON_SVG);

export function renderDashboardHtml({ boardTitle = 'Antigravity 家庭组' } = {}) {
  const safeTitle = String(boardTitle)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}" />
<link rel="shortcut icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="apple-touch-icon" href="/favicon.svg" />
<meta name="theme-color" content="#f7f7f4" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#171612" media="(prefers-color-scheme: dark)" />
<style>
  :root {
    --primary: #f54e00;
    --primary-active: #d04200;
    --primary-soft: rgba(245, 78, 0, 0.11);
    --on-primary: #ffffff;
    --canvas: #f7f7f4;
    --canvas-soft: #fafaf7;
    --surface-card: #ffffff;
    --surface-strong: #e6e5e0;
    --hairline: #e6e5e0;
    --hairline-soft: #efeee8;
    --hairline-strong: #cfcdc4;
    --ink: #26251e;
    --body: #5a5852;
    --muted: #807d72;
    --muted-soft: #a09c92;
    --hover: rgba(38, 37, 30, 0.045);
    --tl-thinking: #dfa88f;
    --tl-grep: #9fc9a2;
    --tl-read: #9fbbe0;
    --tl-edit: #c0a8dd;
    --tl-done: #c08532;
    --good: #1f8a65;
    --good-bg: rgba(31, 138, 101, 0.11);
    --warn: #b7791f;
    --warn-bg: rgba(192, 133, 50, 0.14);
    --danger: #cf2d56;
    --danger-bg: rgba(207, 45, 86, 0.11);
    --danger-soft: rgba(207, 45, 86, 0.12);
    --me-bg: rgba(245, 78, 0, 0.045);
    --r-xs: 4px;
    --r-sm: 6px;
    --r-md: 8px;
    --r-lg: 12px;
    --r-pill: 9999px;
    --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", Arial, sans-serif;
    --font-mono: "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace;
  }

  [data-theme="dark"] {
    --primary: #f54e00;
    --primary-active: #ff641f;
    --primary-soft: rgba(245, 78, 0, 0.18);
    --on-primary: #ffffff;
    --canvas: #141413;
    --canvas-soft: #1a1917;
    --surface-card: #1f1e1b;
    --surface-strong: #2b2a26;
    --hairline: #2d2c28;
    --hairline-soft: #252420;
    --hairline-strong: #3e3c36;
    --ink: #efefe9;
    --body: #b6b3a8;
    --muted: #8a877d;
    --muted-soft: #625f57;
    --hover: rgba(255, 255, 255, 0.045);
    --good: #34b385;
    --good-bg: rgba(52, 179, 133, 0.15);
    --warn: #e09f3e;
    --warn-bg: rgba(224, 159, 62, 0.16);
    --danger: #f05277;
    --danger-bg: rgba(240, 82, 119, 0.16);
    --danger-soft: rgba(240, 82, 119, 0.18);
    --me-bg: rgba(245, 78, 0, 0.09);
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  html { -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
  body {
    background: var(--canvas);
    color: var(--ink);
    font-family: var(--font-sans);
    font-size: 13.5px;
    line-height: 1.45;
    display: flex;
    flex-direction: column;
  }
  a { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
  a:hover { color: var(--primary); }
  button, input, select { font: inherit; color: inherit; }
  button:focus-visible, input:focus-visible, select:focus-visible {
    outline: 1.5px solid var(--primary);
    outline-offset: 1px;
  }
  .num, .mono {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  /* Single Unified 52px Cursor Console Header (No duplicate H1, no fake breadcrumb) */
  .topbar {
    min-height: 52px;
    flex-shrink: 0;
    background: var(--canvas);
    border-bottom: 1px solid var(--hairline);
    padding: 6px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
  }
  .brand-cluster {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex-wrap: wrap;
    row-gap: 4px;
  }
  .brand-mark {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .brand-mark svg {
    width: 24px;
    height: 24px;
    display: block;
  }
  .brand-title {
    font-size: 15px;
    font-weight: 500;
    letter-spacing: -0.015em;
    line-height: 1.25;
    color: var(--ink);
    white-space: nowrap;
  }
  .version-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 22px;
    padding: 0 7px;
    border-radius: var(--r-pill);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline);
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 500;
    color: var(--body);
    line-height: 1;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
  }
  .version-pill:hover {
    border-color: var(--hairline-strong);
    background: var(--surface-card);
    color: var(--ink);
  }
  .sidebar-ver {
    font-size: 11px;
    color: var(--muted);
    text-align: center;
    margin-top: 8px;
  }
  .sync-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 5px 0 9px;
    border-radius: var(--r-pill);
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1;
    color: var(--muted);
    white-space: nowrap;
  }
  .sync-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--good);
    flex-shrink: 0;
    transition: background 0.15s ease, opacity 0.15s ease, transform 0.15s ease;
  }
  .sync-dot.paused {
    background: var(--muted);
    opacity: 0.6;
  }
  .sync-dot.fetching {
    background: var(--primary);
    animation: agf-dot-pulse 0.9s ease-in-out infinite;
  }
  .sync-dot.error {
    background: var(--warn);
  }
  @keyframes agf-dot-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.82); }
  }
  .sync-sep {
    opacity: 0.45;
    user-select: none;
  }

  /* Unified Custom Select & Popover Menu (matches .range-popover aesthetic) */
  .cselect-native {
    position: absolute !important;
    opacity: 0 !important;
    pointer-events: none !important;
    width: 0 !important;
    height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
  }
  .cselect-trigger {
    width: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 34px;
    padding: 6px 10px;
    border-radius: var(--r-md);
    border: 1px solid var(--hairline-strong);
    background: var(--surface-card);
    color: var(--ink);
    font-family: inherit;
    font-size: 13px;
    line-height: 1.35;
    text-align: left;
    cursor: pointer;
    transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
  }
  .cselect-trigger:hover {
    border-color: var(--muted);
    background: var(--canvas-soft);
  }
  .cselect-trigger:focus-visible,
  .cselect-trigger.open {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }
  .cselect-trigger.is-compact {
    width: auto;
    min-height: 20px;
    padding: 1px 5px;
    gap: 3px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--body);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1.2;
    box-shadow: none;
  }
  .cselect-trigger.is-compact:hover,
  .cselect-trigger.is-compact.open,
  .cselect-trigger.is-compact:focus-visible {
    background: var(--hover);
    color: var(--ink);
    border-color: transparent;
    box-shadow: none;
  }
  .cselect-label {
    white-space: normal;
    word-break: break-word;
    line-height: 1.35;
    flex: 1;
    min-width: 0;
  }
  .cselect-trigger.is-compact .cselect-label {
    white-space: nowrap;
    line-height: 1.2;
  }
  .cselect-chev {
    flex-shrink: 0;
    color: var(--muted);
    transition: transform 0.16s ease, color 0.15s ease;
  }
  .cselect-trigger.open .cselect-chev {
    transform: rotate(180deg);
    color: var(--ink);
  }
  .cselect-menu {
    display: none;
    position: fixed;
    top: 0;
    left: 0;
    z-index: 2600;
    padding: 4px;
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    border-radius: var(--r-lg);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.11), 0 2px 6px rgba(0, 0, 0, 0.05);
    max-height: 268px;
    max-width: calc(100vw - 16px);
    overflow-y: auto;
  }
  [data-theme="dark"] .cselect-menu {
    box-shadow: 0 16px 38px rgba(0, 0, 0, 0.48);
  }
  .cselect-menu.open {
    display: block;
    animation: agf-pane-in 0.13s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .cselect-opt {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 7px 9px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--body);
    font-family: inherit;
    font-size: 12.5px;
    line-height: 1.35;
    text-align: left;
    cursor: pointer;
    transition: background 0.1s ease, color 0.1s ease;
  }
  .cselect-menu.is-compact .cselect-opt {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 5px 8px;
  }
  .cselect-opt:hover,
  .cselect-opt.is-focused {
    background: var(--hover);
    color: var(--ink);
  }
  .cselect-opt.is-selected {
    background: var(--primary-soft);
    color: var(--ink);
    font-weight: 500;
  }
  .cselect-opt-text {
    white-space: normal;
    word-break: break-word;
    flex: 1;
    min-width: 0;
  }
  .cselect-check {
    flex-shrink: 0;
    color: var(--primary);
    opacity: 0;
  }
  .cselect-opt.is-selected .cselect-check {
    opacity: 1;
  }

  /* Unified Custom Confirm Dialog */
  .confirm-overlay {
    display: none;
    position: fixed;
    inset: 0;
    z-index: 2550;
    background: rgba(38, 37, 30, 0.32);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  [data-theme="dark"] .confirm-overlay {
    background: rgba(0, 0, 0, 0.55);
  }
  .confirm-overlay.open {
    display: flex;
    animation: agf-fade-in 0.14s ease;
  }
  .confirm-card {
    width: 100%;
    max-width: 392px;
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    border-radius: var(--r-lg);
    padding: 18px 20px 16px;
    box-shadow: 0 20px 48px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06);
    animation: agf-pane-in 0.16s cubic-bezier(0.22, 1, 0.36, 1);
  }
  [data-theme="dark"] .confirm-card {
    box-shadow: 0 24px 56px rgba(0, 0, 0, 0.56);
  }
  .confirm-head {
    display: flex;
    align-items: flex-start;
    gap: 10px;
  }
  .confirm-head > div:last-child {
    min-width: 0;
    flex: 1;
  }
  .confirm-ico {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    background: var(--danger-soft);
    color: var(--danger);
  }
  .confirm-title {
    font-size: 14.5px;
    font-weight: 600;
    color: var(--ink);
    line-height: 1.35;
  }
  .confirm-msg {
    margin-top: 4px;
    font-size: 12.5px;
    color: var(--body);
    line-height: 1.55;
  }
  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
  @keyframes agf-fade-in { from { opacity: 0; } to { opacity: 1; } }
  .icon-refresh {
    display: inline-grid;
    place-items: center;
    width: 18px;
    height: 18px;
    border: none;
    background: transparent;
    color: var(--muted);
    border-radius: 4px;
    cursor: pointer;
  }
  .icon-refresh:hover { color: var(--ink); background: var(--hover); }
  .icon-refresh.spinning svg { animation: agf-spin 0.6s linear infinite; }
  @keyframes agf-spin { to { transform: rotate(360deg); } }

  /* Center Segmented Controls in Header */
  .header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .seg-group {
    display: inline-flex;
    align-items: center;
    height: 30px;
    padding: 2px;
    border-radius: var(--r-md);
    background: var(--surface-strong);
    gap: 1px;
  }
  .seg-group button {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 100%;
    border: none;
    background: transparent;
    color: var(--body);
    font-size: 12.5px;
    font-weight: 500;
    padding: 0 10px;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
    line-height: 1;
    transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
  }
  .panel-head .seg-group {
    height: 26px;
    margin-left: auto;
  }
  .panel-head .seg-group button {
    padding: 0 8px;
    font-size: 11.5px;
  }
  .seg-group button:hover { color: var(--ink); }
  .seg-group button.active {
    background: var(--surface-card);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--hairline);
  }
  .seg-group button.is-tab-loading::after,
  .range-trigger.is-tab-loading .range-chev {
    display: none;
  }
  .seg-group button.is-tab-loading::after {
    display: inline-block;
    content: "";
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 1.5px solid var(--hairline-strong);
    border-top-color: var(--primary);
    animation: agf-spin 0.65s linear infinite;
    flex-shrink: 0;
  }
  .range-picker {
    position: relative;
    display: inline-flex;
  }
  .range-trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border-radius: var(--r-md);
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    color: var(--ink);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    line-height: 1;
    transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
  }
  .range-trigger:hover {
    background: var(--canvas-soft);
    border-color: var(--muted);
  }
  .range-picker.open .range-trigger {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px rgba(245, 78, 0, 0.12);
  }
  .range-ico { color: var(--muted); flex-shrink: 0; }
  .range-picker.open .range-ico { color: var(--primary); }
  .range-dates {
    font-size: 11.5px;
    color: var(--muted);
    font-weight: 400;
  }
  .range-dates:empty { display: none; }
  .range-dates::before { content: "· "; opacity: 0.7; }
  .range-chev {
    color: var(--muted);
    flex-shrink: 0;
    transition: transform 0.16s ease;
  }
  .range-picker.open .range-chev { transform: rotate(180deg); color: var(--ink); }
  .range-trigger.is-tab-loading::after {
    content: "";
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1.5px solid var(--hairline-strong);
    border-top-color: var(--primary);
    animation: agf-spin 0.65s linear infinite;
    flex-shrink: 0;
  }
  .range-popover {
    display: none;
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 180;
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    border-radius: var(--r-lg);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.11), 0 2px 6px rgba(0, 0, 0, 0.05);
    width: 416px;
    max-width: calc(100vw - 24px);
    overflow: hidden;
  }
  [data-theme="dark"] .range-popover {
    box-shadow: 0 16px 38px rgba(0, 0, 0, 0.45);
  }
  .range-picker.open .range-popover {
    display: flex;
    animation: agf-pane-in 0.15s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .range-presets {
    width: 124px;
    flex-shrink: 0;
    padding: 10px 8px;
    background: var(--canvas-soft);
    border-right: 1px solid var(--hairline);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .range-presets-title {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--muted);
    padding: 2px 8px 6px;
    letter-spacing: 0.02em;
  }
  .range-presets button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    border: none;
    background: transparent;
    color: var(--body);
    font-size: 12.5px;
    font-weight: 500;
    padding: 6px 8px;
    border-radius: 6px;
    cursor: pointer;
    text-align: left;
    transition: background-color 0.13s ease, color 0.13s ease;
  }
  .range-presets button:hover {
    background: var(--hover);
    color: var(--ink);
  }
  .range-presets button.active {
    background: var(--surface-card);
    color: var(--primary);
    box-shadow: 0 0 0 1px var(--hairline);
  }
  .range-cal {
    flex: 1;
    padding: 11px 12px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .cal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .cal-month-title {
    flex: 1;
    text-align: center;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink);
  }
  .cal-nav-btn {
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--hairline);
    background: var(--surface-card);
    color: var(--body);
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
    padding: 0 0 1px;
  }
  .cal-nav-btn:hover { background: var(--hover); color: var(--ink); }
  .cal-nav-btn:disabled { opacity: 0.35; cursor: not-allowed; }
  .cal-weekdays, .cal-days {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }
  .cal-weekdays span {
    text-align: center;
    font-size: 10.5px;
    color: var(--muted);
    padding: 2px 0;
  }
  .cal-day {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--ink);
    font-size: 12px;
    font-family: var(--font-mono);
    line-height: 1;
    border-radius: 6px;
    cursor: pointer;
    position: relative;
    transition: background-color 0.1s ease, color 0.1s ease;
  }
  .cal-day:hover:not(:disabled):not(.edge) {
    background: var(--hover);
  }
  .cal-day.other-month { color: var(--muted); opacity: 0.45; }
  .cal-day:disabled { opacity: 0.28; cursor: not-allowed; }
  .cal-day.is-today:not(.edge)::after {
    content: "";
    position: absolute;
    bottom: 2px;
    left: 50%;
    transform: translateX(-50%);
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--primary);
  }
  .cal-day.in-range {
    background: rgba(245, 78, 0, 0.12);
    color: var(--ink);
    border-radius: 3px;
  }
  .cal-day.edge {
    background: var(--primary);
    color: #fff;
    font-weight: 600;
    border-radius: 6px;
  }
  .cal-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--hairline);
  }
  .cal-foot .btn { flex-shrink: 0; }
  .cal-summary {
    font-size: 11px;
    line-height: 1.35;
    color: var(--muted);
    white-space: normal;
    min-width: 0;
    flex: 1;
  }
  .delta-badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: var(--r-pill);
    font-size: 11px;
    font-weight: 500;
    line-height: 1.2;
    white-space: nowrap;
    background: var(--surface-strong);
    color: var(--body);
  }
  .delta-badge.up { background: rgba(245, 78, 0, 0.11); color: #b93d00; }
  .delta-badge.down { background: var(--good-bg); color: var(--good); }
  [data-theme="dark"] .delta-badge.up { color: #ff8c57; }
  .empty-quick-btn {
    border: 1px solid var(--hairline-strong);
    background: var(--surface-card);
    color: var(--ink);
    font-size: 11px;
    font-weight: 500;
    padding: 2px 9px;
    border-radius: var(--r-pill);
    cursor: pointer;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .empty-quick-btn:hover { background: var(--hover); border-color: var(--primary); color: var(--primary); }
  .focus-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: var(--r-pill);
    background: rgba(245, 78, 0, 0.1);
    color: var(--primary);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid rgba(245, 78, 0, 0.25);
    white-space: nowrap;
  }
  .focus-chip:hover { background: rgba(245, 78, 0, 0.16); }
  .model-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px 8px;
    flex-wrap: wrap;
    font-size: 10.5px;
    color: var(--muted);
    margin-top: 2px;
  }
  .adv-details {
    margin: 12px 0;
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    overflow: hidden;
  }
  .adv-details > summary {
    padding: 9px 12px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink);
    cursor: pointer;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    user-select: none;
  }
  .adv-details > summary::-webkit-details-marker { display: none; }
  .adv-details > summary::after {
    content: "▾";
    color: var(--muted);
    transition: transform 0.15s ease;
  }
  .adv-details[open] > summary::after { transform: rotate(180deg); }
  .adv-details-body {
    padding: 10px 12px 12px;
    border-top: 1px solid var(--hairline);
    background: var(--surface-card);
  }
  .pricing-editor {
    display: none;
    margin-bottom: 12px;
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    background: var(--surface-card);
    padding: 10px 12px;
  }
  .pricing-editor.open { display: block; animation: agf-pane-in 0.16s ease; }
  .pricing-list {
    max-height: 220px;
    overflow-y: auto;
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .pricing-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    font-size: 11.5px;
  }
  .pricing-edit-inline {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr auto;
    gap: 5px;
    margin-top: 6px;
    align-items: center;
  }
  .pricing-edit-inline input {
    height: 27px;
    padding: 0 7px;
    font-size: 11.5px;
    border-radius: 5px;
    border: 1px solid var(--hairline-strong);
    background: var(--surface-card);
    color: var(--ink);
    font-family: var(--font-mono);
    width: 100%;
  }
  .admin-dev-list {
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px dashed var(--hairline);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .admin-dev-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 2px 8px;
    flex-wrap: wrap;
    font-size: 11px;
    line-height: 1.4;
    color: var(--body);
    padding: 4px 7px;
    border-radius: 5px;
    background: var(--canvas-soft);
  }
  .admin-dev-ip {
    color: var(--ink);
    font-weight: 500;
  }
  .audit-diag-box {
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    padding: 10px 12px;
    margin-bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .audit-diag-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink);
  }
  .audit-pool-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .audit-pool-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-radius: 6px;
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    font-size: 11px;
    color: var(--body);
  }
  .audit-pool-chip.is-gap {
    border-color: var(--warn);
    color: var(--warn);
  }
  .audit-member-grid {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .audit-member-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    font-size: 11.5px;
  }
  .audit-member-row.is-suspect {
    border-color: var(--warn);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .topbar .btn { height: 30px; }
  #themeBtn, #githubNavBtn { width: 30px; padding: 0; text-decoration: none; }
  .btn-icon { width: 28px; height: 28px; padding: 0; }

  /* Cursor Buttons (8px radius, hairline-only, single Cursor Orange primary) */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: var(--r-md);
    border: 1px solid var(--hairline-strong);
    background: var(--surface-card);
    color: var(--ink);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    line-height: 1;
  }
  .btn:hover { background: var(--canvas-soft); border-color: var(--muted); }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; pointer-events: none; }
  .btn-primary {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--on-primary);
  }
  .btn-primary:hover { background: var(--primary-active); border-color: var(--primary-active); }
  .btn-ink {
    background: var(--ink);
    border-color: var(--ink);
    color: var(--canvas);
  }
  .btn-ink:hover { opacity: 0.88; }
  .btn-ghost {
    background: transparent;
    border-color: transparent;
    color: var(--body);
    padding: 0 8px;
  }
  .btn-ghost:hover { background: var(--hover); color: var(--ink); border-color: transparent; }
  .btn-sm { height: 27px; padding: 0 9px; font-size: 12px; border-radius: var(--r-sm); }
  .btn-danger {
    background: transparent;
    border-color: transparent;
    color: var(--danger);
  }
  .btn-danger:hover { background: var(--danger-bg); border-color: transparent; }

  /* Main Console Shell — Single-Screen 1080p Fit on Desktop */
  .shell {
    width: 100%;
    max-width: 1760px;
    margin: 0 auto;
    padding: 12px 20px 8px;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }
  @media (min-width: 1040px) and (min-height: 760px) {
    body { overflow: hidden; }
    .shell { overflow: hidden; }
  }

  /* Compact Single-Line Reconciliation Notice */
  .callout {
    display: none;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: var(--r-md);
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    font-size: 12px;
    color: var(--body);
    flex-shrink: 0;
  }
  .callout.show { display: flex; }
  .callout.warn-box {
    background: var(--danger-bg);
    border-color: color-mix(in srgb, var(--danger) 30%, var(--hairline));
    color: var(--ink);
  }
  .callout.amber-box {
    background: var(--warn-bg);
    border-color: color-mix(in srgb, var(--warn) 32%, var(--hairline));
    color: var(--ink);
  }
  .callout-icon { width: 14px; height: 14px; flex-shrink: 0; color: var(--good); }
  .callout.warn-box .callout-icon { color: var(--danger); }
  .callout.amber-box .callout-icon { color: var(--warn); }
  .callout-strong { font-weight: 600; color: var(--ink); }

  /* Row 1: 4 Crisp Cursor KPI Cards */
  .kpi-grid {
    display: grid;
    grid-template-columns: 1.18fr 1.28fr 0.92fr 0.92fr;
    gap: 10px;
    flex-shrink: 0;
  }
  .kpi-card {
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    border-radius: var(--r-lg);
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    gap: 5px;
    width: 100%;
    min-width: 0;
  }
  .kpi-card.clickable {
    cursor: pointer;
    text-align: left;
    transition: border-color 0.12s ease;
  }
  .kpi-card.clickable:hover { border-color: var(--hairline-strong); background: var(--canvas-soft); }
  .kpi-head {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--muted);
  }
  #heroPacingReset {
    font-size: 11px;
    line-height: 1.35;
    text-align: right;
    margin-left: auto;
  }
  #kpiMasterMeta {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
    margin-left: auto;
    flex-wrap: wrap;
  }
  #kpiMasterBody { width: 100%; }
  .kpi-val-row {
    display: flex;
    align-items: center;
    gap: 6px 8px;
    flex-wrap: wrap;
    min-height: 29px;
    min-width: 0;
  }
  /* Cursor signature: weight 400 editorial display numbers with negative tracking */
  .kpi-val {
    font-family: var(--font-mono);
    font-size: 25px;
    font-weight: 400;
    letter-spacing: -0.03em;
    line-height: 1.15;
    color: var(--ink);
    white-space: nowrap;
  }
  .kpi-sub {
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--muted);
    white-space: normal;
    word-break: break-word;
  }

  /* Badges & Pills */
  .ntag {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--r-pill);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    line-height: 1.35;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .ntag-good { background: var(--good-bg); color: var(--good); }
  .ntag-warn { background: var(--warn-bg); color: var(--warn); }
  .ntag-over { background: var(--danger-bg); color: var(--danger); }
  .ntag-gray { background: var(--surface-strong); color: var(--ink); }
  .ntag-ver {
    background: var(--canvas-soft);
    color: var(--body);
    border: 1px solid var(--hairline);
    font-weight: 500;
  }
  .ntag-me { background: rgba(245, 78, 0, 0.12); color: var(--primary); }

  /* Row 2: Two-Pane Workspace Grid (Left Member Ledger + Right Telemetry Stack) */
  .workspace-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.94fr) minmax(304px, 1fr);
    gap: 10px;
  }
  .panel-card {
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    border-radius: var(--r-lg);
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
  }
  .panel-head {
    padding: 10px 16px;
    border-bottom: 1px solid var(--hairline-soft);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px 10px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .panel-title-wrap {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 8px;
    min-width: 0;
  }
  .panel-h2 {
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ink);
    white-space: normal;
  }
  .panel-caption {
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--muted);
    white-space: normal;
  }

  /* Share Ribbon Strip inside Left Card */
  .ribbon-strip {
    padding: 9px 16px;
    background: var(--canvas-soft);
    border-bottom: 1px solid var(--hairline-soft);
    flex-shrink: 0;
  }
  .ribbon-track {
    width: 100%;
    height: 6px;
    border-radius: var(--r-pill);
    background: var(--surface-strong);
    display: flex;
    overflow: hidden;
    gap: 2px;
  }
  .ribbon-seg {
    height: 100%;
    min-width: 4px;
    cursor: pointer;
    transition: opacity 0.12s ease;
  }
  .ribbon-seg:hover { opacity: 0.78; }
  .legend-list {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--body);
  }
  .legend-item { display: inline-flex; align-items: center; gap: 5px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }

  /* Member Ledger Table */
  .table-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  table { width: 100%; min-width: 640px; border-collapse: collapse; }
  thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--surface-card);
    text-align: left;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: var(--muted);
    padding: 9px 10px;
    border-bottom: 1px solid var(--hairline);
    white-space: nowrap;
  }
  th.sortable { cursor: pointer; user-select: none; }
  th.sortable:hover { color: var(--ink); }
  th.sortable.active-sort { color: var(--ink); }
  .sort-ind { display: inline-block; margin-left: 3px; font-size: 10px; color: var(--primary); }
  .sort-ind:empty { display: none; }
  th:first-child, td:first-child { padding-left: 16px; }
  th:last-child, td:last-child { padding-right: 16px; padding-left: 12px; }
  th.r, td.r { text-align: right; }
  th.c, td.c { text-align: center; }
  th.col-cap { width: 168px; }
  th.col-share { width: 112px; white-space: normal; }
  th.col-tok { width: 140px; }
  th.col-model { width: 176px; }
  td {
    padding: 11px 10px;
    border-bottom: 1px solid var(--hairline-soft);
    vertical-align: middle;
  }
  tr.member-row { cursor: pointer; transition: background-color 0.12s ease; }
  tr.member-row:hover td { background: var(--canvas-soft); }
  tr.member-row.is-me td { background: var(--me-bg); }
  tr.member-row.is-me td:first-child { box-shadow: inset 2px 0 0 var(--primary); }
  tr.member-row.is-expanded td {
    background: var(--canvas-soft);
    border-bottom-color: transparent;
  }
  tr.detail-row td {
    background: var(--canvas-soft);
    padding: 2px 16px 14px;
    border-bottom: 1px solid var(--hairline);
  }

  .member-cell { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
  .member-info { min-width: 0; flex: 1; }
  .toggle-tri {
    width: 18px;
    height: 18px;
    margin-top: 2px;
    border-radius: 5px;
    display: inline-grid;
    place-items: center;
    color: var(--muted);
    transition: transform 0.14s ease, background-color 0.12s ease, color 0.12s ease;
    flex-shrink: 0;
  }
  tr.member-row:hover .toggle-tri { background: var(--hover); color: var(--ink); }
  .toggle-tri.open { transform: rotate(90deg); color: var(--ink); }
  .member-name-row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; row-gap: 3px; }
  .member-name-row .ntag { padding: 1px 6px; font-size: 10.5px; letter-spacing: 0; line-height: 1.45; }
  .member-name { font-weight: 600; font-size: 13.5px; color: var(--ink); margin-right: 1px; }
  .member-sub {
    font-size: 11px;
    color: var(--muted);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 10px;
    margin-top: 4px;
    line-height: 1.35;
  }
  .member-dev-row {
    font-size: 10.5px;
    color: var(--muted);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 6px;
    margin-top: 3px;
    line-height: 1.35;
  }
  .member-dev-row .ntag { padding: 0 5px; font-size: 10px; line-height: 1.5; letter-spacing: 0; }
  .dev-tag-chip {
    display: inline-flex;
    align-items: center;
    padding: 0 5px;
    border-radius: var(--r-xs);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline);
    color: var(--ink);
    font-size: 10px;
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
  }
  .dev-cnt-chip {
    display: inline-flex;
    align-items: center;
    padding: 0 5px;
    border-radius: var(--r-xs);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    color: var(--muted);
    font-size: 10px;
    line-height: 1.5;
    white-space: nowrap;
  }
  .dev-cnt-chip.is-multi {
    background: var(--warn-bg);
    border-color: transparent;
    color: var(--warn);
    font-weight: 600;
  }
  .member-dev-plat { color: var(--body); font-weight: 500; white-space: nowrap; }
  .member-dev-net { opacity: 0.9; white-space: nowrap; }
  .member-email-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--body);
    min-width: 0;
    word-break: break-all;
  }
  .acct-check-ico {
    color: var(--good);
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
  }
  .meta-sep { color: var(--muted-soft); user-select: none; }
  .meta-chunk { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
  .nw { white-space: nowrap; }
  .live-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
  .live-dot.on { background: var(--good); }
  .live-dot.off { background: var(--muted-soft); }

  /* Quota Progress Bar */
  .meter-box { min-width: 136px; }
  .meter-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 6px;
    flex-wrap: wrap;
    font-size: 11.5px;
    margin-bottom: 5px;
  }
  .meter-pct { font-weight: 600; color: var(--ink); }
  .meter-pct.warn { color: var(--warn); }
  .meter-pct.over { color: var(--danger); }
  .meter-cap { color: var(--muted); font-size: 11px; }
  .meter-track {
    width: 100%;
    height: 5px;
    border-radius: var(--r-pill);
    background: var(--surface-strong);
    overflow: hidden;
  }
  .meter-fill { height: 100%; border-radius: var(--r-pill); transition: width 0.2s ease; }
  .meter-fill.ok { background: var(--good); }
  .meter-fill.warn { background: var(--warn); }
  .meter-fill.over { background: var(--danger); }

  .spend-cell { font-size: 14px; font-weight: 600; color: var(--ink); white-space: nowrap; }
  .sub-cell { font-size: 11px; line-height: 1.35; color: var(--muted); margin-top: 2px; }
  td.r .sub-cell {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 1px 7px;
  }
  td.c .sub-cell {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1px 7px;
  }
  .model-cell-main { font-size: 13px; font-weight: 500; line-height: 1.35; color: var(--ink); word-break: break-word; }

  /* Expanded Row 3-Col Sub-Pane */
  .detail-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    align-items: stretch;
  }
  .detail-col {
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
  }
  .detail-col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px 8px;
    flex-wrap: wrap;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--hairline-soft);
  }
  .detail-col h4 {
    font-size: 12px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ink);
    margin: 0;
  }
  .detail-col-meta {
    font-size: 11px;
    line-height: 1.35;
    color: var(--muted);
    white-space: normal;
    margin-left: auto;
    text-align: right;
  }
  .detail-win-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .detail-win-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    line-height: 1.35;
    margin-bottom: 4px;
  }
  .detail-win-head > span:last-child {
    margin-left: auto;
    text-align: right;
  }
  .detail-win-sub {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px 8px;
    flex-wrap: wrap;
    font-size: 10.5px;
    line-height: 1.35;
    color: var(--muted);
    margin-bottom: 4px;
  }
  .detail-kv-grid {
    margin-top: auto;
    padding-top: 9px;
    border-top: 1px solid var(--hairline-soft);
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .detail-kv-tile {
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    border-radius: var(--r-sm);
    padding: 5px 8px;
    min-width: 0;
  }
  .detail-kv-lbl {
    font-size: 10px;
    color: var(--muted);
    line-height: 1.25;
    margin-bottom: 2px;
  }
  .detail-kv-val {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 4px;
    font-size: 11px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--ink);
    word-break: break-word;
  }
  .detail-kv-val span {
    color: var(--muted);
    font-weight: 400;
  }
  .d7-summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .d7-stat {
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    border-radius: var(--r-sm);
    padding: 5px 7px;
    min-width: 0;
  }
  .d7-stat-lbl {
    font-size: 10px;
    color: var(--muted);
    line-height: 1.2;
    margin-bottom: 2px;
  }
  .d7-stat-val {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink);
    line-height: 1.25;
    white-space: nowrap;
  }
  .d7-stat-sub {
    font-size: 9.5px;
    color: var(--muted);
    line-height: 1.25;
    margin-top: 1px;
    white-space: nowrap;
  }
  .d7-chart {
    flex: 1;
    min-height: 116px;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    padding: 2px 0 0;
    user-select: none;
  }
  .d7-plot {
    position: relative;
    flex: 1;
    min-height: 86px;
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
    align-items: end;
    padding: 18px 2px 0;
  }
  .d7-avg-layer {
    position: absolute;
    left: 0;
    right: 0;
    top: 18px;
    bottom: 0;
    pointer-events: none;
  }
  .d7-avg-line {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 1;
    border-top: 1px dashed var(--hairline-strong);
  }
  .d7-avg-lbl {
    position: absolute;
    right: 0;
    z-index: 3;
    font-size: 9px;
    line-height: 1.25;
    color: var(--muted);
    background: var(--surface-card);
    border: 1px solid var(--hairline-soft);
    padding: 0 4px;
    border-radius: 3px;
  }
  .mini-col {
    position: relative;
    z-index: 2;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    cursor: pointer;
    padding: 0 2px;
    border-radius: var(--r-xs);
    outline: none;
  }
  .mini-col.is-cycle-start::before {
    content: "";
    position: absolute;
    left: -2px;
    top: -12px;
    bottom: 0;
    border-left: 1px dashed var(--hairline-strong);
    pointer-events: none;
  }
  .mini-bar {
    position: relative;
    width: 100%;
    max-width: 24px;
    min-height: 3px;
    border-radius: 4px 4px 1px 1px;
    transition: opacity 0.12s ease, transform 0.12s ease, box-shadow 0.12s ease;
  }
  .mini-val {
    position: absolute;
    bottom: calc(100% + 3px);
    left: 50%;
    transform: translateX(-50%);
    font-size: 9.5px;
    line-height: 1;
    color: var(--muted);
    white-space: nowrap;
    pointer-events: none;
    transition: color 0.12s ease;
  }
  .d7-chart.is-hovering .mini-col:not(.is-active) .mini-bar { opacity: 0.55; }
  .mini-col.is-active .mini-bar,
  .mini-col:hover .mini-bar {
    opacity: 1;
    box-shadow: 0 0 0 1.5px var(--surface-card), 0 0 0 2.5px var(--primary-soft);
  }
  .mini-col.is-active .mini-val,
  .mini-col:hover .mini-val {
    color: var(--ink);
    font-weight: 600;
  }
  .d7-axis {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
    padding: 5px 2px 2px;
    border-top: 1px solid var(--hairline-soft);
  }
  .d7-day {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    cursor: pointer;
    min-width: 0;
  }
  .mini-lbl {
    font-size: 10px;
    color: var(--muted);
    line-height: 1.1;
    transition: color 0.12s ease;
  }
  .d7-day.is-today .mini-lbl,
  .d7-day.is-active .mini-lbl {
    color: var(--ink);
    font-weight: 600;
  }
  .d7-day-tag {
    font-size: 8.5px;
    line-height: 1.15;
    padding: 0 3px;
    border-radius: 3px;
    color: var(--muted);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    white-space: nowrap;
  }
  .d7-day-tag.is-today {
    color: var(--primary);
    background: var(--primary-soft);
    border-color: transparent;
    font-weight: 600;
  }
  .d7-readout {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px 8px;
    flex-wrap: wrap;
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    border-radius: var(--r-sm);
    padding: 5px 9px;
    font-size: 10.5px;
    line-height: 1.35;
    color: var(--body);
  }
  .d7-readout-left {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--ink);
    font-weight: 600;
    white-space: nowrap;
  }
  .d7-readout-badge {
    font-size: 9.5px;
    font-weight: 500;
    padding: 0 4px;
    border-radius: 3px;
    background: var(--primary-soft);
    color: var(--primary);
  }
  .d7-readout-badge.is-cycle {
    background: var(--surface-strong);
    color: var(--body);
  }
  .d7-readout-right {
    color: var(--muted);
    margin-left: auto;
    text-align: right;
  }
  .dev-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .dev-item {
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-soft);
    border-radius: var(--r-sm);
    padding: 6px 9px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .dev-top, .dev-bot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px 8px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .dev-id-grp {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--body);
  }
  .dev-id-tag { font-weight: 600; color: var(--ink); }
  .dev-id-grp .ntag { padding: 0 5px; font-size: 10px; line-height: 1.5; }
  .dev-time { font-size: 10.5px; color: var(--muted); white-space: nowrap; flex-shrink: 0; margin-left: auto; }
  .dev-net {
    font-size: 10.5px;
    line-height: 1.35;
    color: var(--muted);
    min-width: 0;
    white-space: normal;
    word-break: break-word;
  }
  .dev-usage {
    font-size: 10.5px;
    color: var(--body);
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
    margin-left: auto;
  }
  .detail-model-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .detail-model-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .detail-model-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    font-size: 11.5px;
    line-height: 1.35;
  }
  .detail-model-track {
    width: 100%;
    height: 4px;
    border-radius: var(--r-pill);
    background: var(--surface-strong);
    overflow: hidden;
  }
  .detail-model-fill {
    height: 100%;
    border-radius: var(--r-pill);
  }
  .detail-audit-box {
    margin-top: auto;
    padding: 8px 10px;
    border-radius: var(--r-sm);
    background: var(--danger-bg);
    border: 1px solid color-mix(in srgb, var(--danger) 28%, var(--hairline));
  }
  .detail-audit-box.is-warn {
    background: var(--warn-bg);
    border-color: color-mix(in srgb, var(--warn) 32%, var(--hairline));
  }
  .detail-audit-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px 6px;
    flex-wrap: wrap;
    font-size: 11px;
    font-weight: 600;
    color: var(--danger);
  }
  .detail-audit-box.is-warn .detail-audit-head {
    color: var(--warn);
  }
  .detail-audit-head span:first-child {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .detail-audit-time {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--muted);
    flex-shrink: 0;
    margin-left: auto;
  }
  .detail-audit-body {
    margin-top: 4px;
    font-size: 11px;
    line-height: 1.5;
    color: var(--ink);
    word-break: break-word;
  }
  .detail-audit-explain {
    margin-top: 5px;
    padding-top: 5px;
    border-top: 1px dashed color-mix(in srgb, var(--danger) 22%, var(--hairline));
    font-size: 10.5px;
    line-height: 1.5;
    color: var(--body);
    word-break: break-word;
  }
  .detail-audit-box.is-warn .detail-audit-explain {
    border-top-color: color-mix(in srgb, var(--warn) 26%, var(--hairline));
  }
  .detail-foot-meta {
    margin-top: auto;
    padding-top: 8px;
    border-top: 1px solid var(--hairline-soft);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px 8px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--muted);
  }

  /* Empty Onboarding Pane inside Left Card */
  .empty-pane {
    margin: 16px;
    padding: 20px 22px;
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline);
  }
  .empty-pane h3 {
    font-size: 15px;
    font-weight: 500;
    color: var(--ink);
    margin-bottom: 8px;
  }
  .empty-steps {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12.5px;
    color: var(--body);
    margin-bottom: 14px;
  }
  .empty-code {
    margin-bottom: 14px;
    padding: 9px 12px;
    border-radius: var(--r-md);
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    font-size: 12px;
    line-height: 1.5;
    color: var(--ink);
    white-space: pre-wrap;
    word-break: break-all;
  }

  /* Right Column: Stacked Activity Chart + Model Mix */
  .telemetry-col {
    display: grid;
    grid-template-rows: 0.95fr 1.05fr;
    gap: 10px;
    min-height: 0;
  }
  .panel-body {
    flex: 1;
    min-height: 0;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: auto;
  }
  .svg-wrap { position: relative; width: 100%; flex: 1; display: flex; align-items: center; justify-content: center; min-height: 120px; }
  .svg-chart { width: 100%; height: auto; max-height: 175px; aspect-ratio: 560 / 150; display: block; overflow: visible; }
  .h-bar-rect { transition: fill-opacity 0.12s ease; }
  .h-bar-g:hover .h-bar-rect { fill-opacity: 1; }
  .chart-tip {
    position: absolute;
    top: 0;
    right: 0;
    max-width: 100%;
    font-size: 11px;
    line-height: 1.35;
    text-align: right;
    color: var(--ink);
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    padding: 2px 8px;
    border-radius: var(--r-xs);
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.1s ease;
    z-index: 3;
  }
  .chart-tip.show { opacity: 1; }

  .model-list { display: flex; flex-direction: column; gap: 9px; width: 100%; }
  .model-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    line-height: 1.35;
    margin-bottom: 3px;
  }
  .model-name {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    font-weight: 500;
    line-height: 1.35;
    color: var(--ink);
    min-width: 0;
    flex: 1;
  }
  .model-name .dot {
    margin-top: 4.5px;
    flex-shrink: 0;
  }
  .model-name-text {
    min-width: 0;
    flex: 1;
    word-break: break-word;
  }
  .model-name-text .ntag {
    vertical-align: 1px;
  }
  .tok-strip {
    margin-top: 10px;
    padding-top: 9px;
    border-top: 1px solid var(--hairline-soft);
    width: 100%;
    flex-shrink: 0;
  }
  .tok-strip-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    margin-bottom: 5px;
  }
  .tok-bar {
    height: 5px;
    border-radius: var(--r-pill);
    background: var(--surface-strong);
    display: flex;
    overflow: hidden;
    gap: 1.5px;
  }
  .tok-bar > span { height: 100%; min-width: 2px; }
  .tok-legend {
    margin-top: 5px;
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--muted);
  }

  /* Compact 1-Line Console Footer */
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px 12px;
    flex-wrap: wrap;
    font-size: 11px;
    line-height: 1.4;
    color: var(--muted);
    flex-shrink: 0;
    padding: 0 2px;
  }
  .foot > span:last-child {
    white-space: nowrap;
    margin-left: auto;
  }
  .foot-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .foot-link {
    color: var(--muted);
    text-decoration: none;
    transition: color 0.14s ease;
  }
  .foot-link:hover {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  /* Cursor Settings-Style 2-Pane Modal & Guide Modal */
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(20, 20, 19, 0.42);
    backdrop-filter: blur(2px);
    -webkit-backdrop-filter: blur(2px);
    display: none;
    justify-content: center;
    align-items: center;
    padding: 20px;
    z-index: 50;
  }
  .overlay.open { display: flex; }

  .settings-modal {
    width: min(900px, 95vw);
    height: min(710px, 92vh);
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    border-radius: var(--r-lg);
    display: flex;
    overflow: hidden;
  }
  .settings-modal.is-locked {
    width: min(460px, 94vw);
    height: auto;
    max-height: 90vh;
  }
  .settings-modal.is-locked .settings-sidebar {
    display: none;
  }
  .settings-modal.is-locked #adminAuthBox {
    padding: 24px 26px 26px;
  }
  .settings-modal.is-locked .admin-auth-card {
    margin: 0;
    max-width: none;
  }
  .settings-modal.is-locked .admin-loading-box {
    min-height: 176px;
  }
  .admin-auth-card {
    max-width: 400px;
    margin: 48px auto;
  }
  .settings-sidebar {
    width: 210px;
    background: var(--canvas);
    border-right: 1px solid var(--hairline);
    padding: 16px 12px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    flex-shrink: 0;
  }
  .sidebar-head {
    padding: 2px 8px 12px;
    border-bottom: 1px solid var(--hairline);
    margin-bottom: 10px;
  }
  .sidebar-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink);
  }
  .sidebar-sub {
    font-size: 11px;
    color: var(--muted);
    margin-top: 2px;
  }
  .sidebar-nav {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .sidebar-nav button {
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border-radius: var(--r-md);
    border: 1px solid transparent;
    background: transparent;
    color: var(--body);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .sidebar-nav button:hover { color: var(--ink); background: var(--hover); }
  .sidebar-nav button.active {
    background: var(--surface-card);
    border-color: var(--hairline);
    color: var(--ink);
  }
  .settings-main {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    background: var(--surface-card);
  }
  .settings-topbar {
    height: 46px;
    padding: 0 20px;
    border-bottom: 1px solid var(--hairline);
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
  }
  .settings-pane-title { font-size: 14px; font-weight: 600; color: var(--ink); }
  .settings-body {
    flex: 1;
    padding: 18px 22px 28px;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .tab-pane { display: none; }
  .tab-pane.active {
    display: block;
    animation: agf-pane-in 0.17s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .modal-card {
    width: min(560px, 100%);
    max-height: 86vh;
    overflow-y: auto;
    background: var(--surface-card);
    border: 1px solid var(--hairline-strong);
    border-radius: var(--r-lg);
    padding: 20px 22px;
  }
  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 14px;
  }
  .modal-head h2 { font-size: 15px; font-weight: 600; }

  .sec-h { font-size: 13px; font-weight: 600; color: var(--ink); margin: 14px 0 8px; }
  .sec-h:first-child { margin-top: 0; }
  .field { margin-bottom: 8px; min-width: 0; }
  .field label { display: block; font-size: 12px; line-height: 1.4; color: var(--body); margin-bottom: 4px; font-weight: 500; }
  .field input, .field select {
    width: 100%;
    height: 34px;
    padding: 0 11px;
    border-radius: var(--r-md);
    border: 1px solid var(--hairline-strong);
    background: var(--surface-card);
    color: var(--ink);
    font-size: 13px;
  }
  .field input:focus, .field select:focus {
    border-color: var(--primary);
    outline: none;
  }
  .row-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: start; }
  .row-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; align-items: start; }
  .color-row {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 10px;
    border-radius: var(--r-md);
    border: 1px solid var(--hairline-strong);
    background: var(--surface-card);
  }
  .color-dots { display: flex; align-items: center; gap: 6px; }
  .color-dot {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    border: 1px solid rgba(38, 37, 30, 0.16);
    cursor: pointer;
    padding: 0;
  }
  .color-dot.active { box-shadow: 0 0 0 2px var(--surface-card), 0 0 0 3.5px var(--ink); }
  .color-sep { width: 1px; height: 14px; background: var(--hairline-strong); flex-shrink: 0; }
  .color-custom {
    position: relative;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    overflow: hidden;
    border: 1px solid var(--hairline-strong);
    flex-shrink: 0;
  }
  .color-custom input[type="color"] {
    position: absolute;
    inset: -6px;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    background: transparent;
    cursor: pointer;
  }
  .invite-box {
    margin-top: 12px;
    padding: 12px 14px;
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline-strong);
    word-break: break-all;
    font-size: 12px;
  }
  .member-admin-card {
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    padding: 9px 12px;
    margin-bottom: 7px;
  }
  .member-admin-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    flex-wrap: wrap;
  }
  .member-admin-info {
    min-width: 0;
    flex: 1 1 240px;
  }
  .member-admin-name-row {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    row-gap: 3px;
  }
  .member-admin-meta {
    font-size: 11px;
    line-height: 1.4;
    color: var(--muted);
    margin-top: 3px;
    word-break: break-word;
  }
  .member-admin-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    flex-shrink: 0;
    margin-left: auto;
  }
  .member-edit-form {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--hairline);
    display: none;
  }
  .member-edit-form.open { display: block; }
  .log-list { display: flex; flex-direction: column; gap: 6px; }
  .log-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 11px;
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline);
    font-size: 12px;
    line-height: 1.45;
  }
  .log-row > div:first-child {
    min-width: 0;
    flex: 1;
    word-break: break-word;
  }
  .log-row .btn {
    flex-shrink: 0;
  }
  .guide-card {
    background: var(--canvas-soft);
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    padding: 13px 15px;
    margin-bottom: 10px;
    font-size: 12.5px;
  }
  .code-block {
    margin-top: 8px;
    padding: 8px 11px;
    border-radius: var(--r-md);
    background: var(--surface-card);
    border: 1px solid var(--hairline);
    font-size: 11.5px;
    line-height: 1.5;
    min-width: 0;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .gate {
    width: 100%;
    max-width: 400px;
    margin: auto;
    padding: 24px;
    border-radius: var(--r-lg);
    background: var(--surface-card);
    border: 1px solid var(--hairline);
  }
  .msg-line { font-size: 12px; margin-top: 7px; min-height: 16px; }
  .toast {
    position: fixed;
    top: 18px;
    left: 50%;
    transform: translate(-50%, -10px);
    z-index: 220;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: calc(100vw - 24px);
    padding: 8px 14px;
    border-radius: var(--r-pill);
    background: var(--ink);
    color: var(--canvas);
    border: 1px solid var(--hairline-strong);
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.4;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.16s ease, transform 0.16s ease;
    white-space: normal;
  }
  .toast.show {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  .toast-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #34b385;
    flex-shrink: 0;
  }
  .toast.err .toast-dot { background: #f05277; }

  /* Subtle Cursor-Style Loading & Tab Transition Animations */
  .top-progress {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    z-index: 999;
    pointer-events: none;
    overflow: hidden;
    opacity: 0;
    transition: opacity 0.2s ease;
  }
  .top-progress.active { opacity: 1; }
  .top-progress-bar {
    position: absolute;
    inset: 0 auto 0 0;
    width: 42%;
    background: linear-gradient(90deg, transparent 0%, var(--primary) 45%, #ff864c 70%, transparent 100%);
    transform: translateX(-110%);
    animation: agf-progress-glide 1.05s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
  .top-progress.finishing .top-progress-bar {
    width: 100%;
    animation: none;
    transform: translateX(0);
    background: var(--primary);
    transition: transform 0.16s ease-out;
  }
  @keyframes agf-progress-glide {
    0% { transform: translateX(-110%); }
    100% { transform: translateX(340%); }
  }
  @keyframes agf-shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  @keyframes agf-pane-in {
    from { opacity: 0; transform: translateY(4px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes agf-chart-pop {
    from { opacity: 0.35; transform: translateY(4px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .skel {
    display: inline-block;
    border-radius: 5px;
    background: linear-gradient(90deg, var(--surface-strong) 25%, var(--canvas-soft) 50%, var(--surface-strong) 75%);
    background-size: 240% 100%;
    animation: agf-shimmer 1.35s ease-in-out infinite;
    vertical-align: middle;
  }
  .shell.is-fetching .kpi-val,
  .shell.is-fetching .kpi-sub,
  .shell.is-fetching #memberRows,
  .shell.is-fetching #hourlyChart,
  .shell.is-fetching #modelList,
  .shell.is-fetching #shareRibbon {
    opacity: 0.56;
    transition: opacity 0.14s ease;
  }
  .kpi-val, .kpi-sub, #memberRows, #hourlyChart, #modelList, #shareRibbon {
    transition: opacity 0.18s ease;
  }
  .agf-reveal {
    animation: agf-pane-in 0.19s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .svg-chart.chart-pop {
    animation: agf-chart-pop 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .panel-card { position: relative; }
  .panel-load-line {
    position: absolute;
    top: 0;
    left: 1px;
    right: 1px;
    height: 2px;
    border-radius: var(--r-lg) var(--r-lg) 0 0;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.16s ease;
  }
  .shell.is-fetching .panel-load-line { opacity: 1; }
  .panel-load-line::after {
    content: "";
    position: absolute;
    inset: 0 auto 0 0;
    width: 38%;
    background: linear-gradient(90deg, transparent, var(--primary), transparent);
    animation: agf-progress-glide 1.1s ease-in-out infinite;
  }
  .inline-spin {
    display: inline-block;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1.6px solid var(--hairline-strong);
    border-top-color: var(--primary);
    animation: agf-spin 0.65s linear infinite;
    flex-shrink: 0;
    vertical-align: -1.5px;
  }
  .btn.btn-loading {
    pointer-events: none;
    opacity: 0.84;
  }
  .btn.btn-loading::before {
    content: "";
    display: inline-block;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    border: 1.6px solid currentColor;
    border-right-color: transparent;
    animation: agf-spin 0.65s linear infinite;
    flex-shrink: 0;
  }
  .admin-loading-box {
    display: none;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 10px;
    height: 100%;
    min-height: 240px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .admin-loading-box.show { display: flex; }
  .admin-loading-box .inline-spin {
    width: 18px;
    height: 18px;
    border-width: 2px;
  }
  .detail-skel-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 2px 0;
  }
  .detail-skel-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 11.5px;
    color: var(--muted);
  }
  /* Master Subscription Quota compact KPI meters & admin gauges */
  .mq-tier-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    background: var(--primary-soft);
    color: var(--primary);
    letter-spacing: 0.01em;
  }
  .mq-bars {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 2px;
  }
  .mq-row {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr) minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    font-size: 11px;
  }
  .mq-fam {
    font-weight: 600;
    color: var(--body);
    white-space: nowrap;
  }
  .mq-slot {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .mq-slot-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 2px 4px;
    flex-wrap: wrap;
    font-size: 10.5px;
    line-height: 1.25;
    color: var(--muted);
  }
  .mq-slot-top strong { font-weight: 600; color: var(--ink); margin-left: auto; }
  .mq-slot-top strong.ok { color: var(--good); }
  .mq-slot-top strong.low { color: var(--warn); }
  .mq-slot-top strong.limited { color: var(--danger); }
  .mq-track {
    height: 4px;
    border-radius: 999px;
    background: var(--surface-strong);
    overflow: hidden;
  }
  .mq-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--good);
    transition: width .32s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .mq-fill.low { background: var(--warn); }
  .mq-fill.limited { background: var(--danger); }
  .mq-sub {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 2px;
    padding-top: 6px;
    border-top: 1px solid var(--hairline-soft);
    font-size: 11px;
    line-height: 1.35;
  }
  .mq-sub-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 3px 10px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .mq-sub-acct {
    color: var(--body);
    font-weight: 500;
    min-width: 0;
    word-break: break-all;
  }
  .mq-sub-item {
    color: var(--muted);
    white-space: nowrap;
  }
  .mq-sub-item.warn { color: var(--warn); }
  .mq-sub-item.danger { color: var(--danger); }
  .mq-admin-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .mq-gauge-card {
    padding: 10px 12px;
    border-radius: var(--r-md);
    background: var(--canvas-soft);
    border: 1px solid var(--hairline);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mq-gauge-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 4px 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    line-height: 1.35;
    color: var(--muted);
  }
  .mq-gauge-val {
    font-size: 20px;
    font-weight: 500;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .mq-gauge-val.ok { color: var(--good); }
  .mq-gauge-val.low { color: var(--warn); }
  .mq-gauge-val.limited { color: var(--danger); }
  @media (prefers-reduced-motion: reduce) {
    .top-progress-bar, .panel-load-line::after, .skel, .inline-spin,
    .btn.btn-loading::before, .seg-group button.is-tab-loading::after,
    .range-trigger.is-tab-loading::after, .range-picker.open .range-popover,
    .icon-refresh.spinning svg, .tab-pane.active, .agf-reveal, .svg-chart.chart-pop {
      animation: none !important;
    }
  }

  @media (max-width: 1240px) {
    .topbar { padding: 8px 16px; flex-wrap: wrap; }
  }
  @media (max-width: 1039px) {
    body { overflow: auto; }
    .topbar { height: auto; padding: 10px 14px; flex-wrap: wrap; }
    .kpi-grid { grid-template-columns: 1fr 1fr; }
    .workspace-grid { grid-template-columns: 1fr; }
    .telemetry-col { grid-template-rows: auto auto; }
    .detail-grid { grid-template-columns: 1fr; }
    .settings-modal { flex-direction: column; height: 90vh; }
    .settings-modal.is-locked { height: auto; }
    .settings-sidebar { width: 100%; border-right: none; border-bottom: 1px solid var(--hairline); padding: 10px 12px; gap: 8px; }
    .sidebar-nav { flex-direction: row; overflow-x: auto; }
    .sidebar-nav button { width: auto; white-space: nowrap; }
  }
  @media (max-width: 600px) {
    .brand-title { white-space: normal; }
    .kpi-grid { grid-template-columns: 1fr; }
    .row-2, .row-3 { grid-template-columns: 1fr; }
    .detail-grid { grid-template-columns: 1fr; }
    .range-picker.open .range-popover { flex-direction: column; width: min(320px, calc(100vw - 24px)); }
    .range-presets { width: 100%; border-right: none; border-bottom: 1px solid var(--hairline); flex-direction: row; flex-wrap: wrap; }
    .range-presets-title { width: 100%; }
    .range-presets button { width: auto; }
  }
</style>
</head>
<body>
<div class="top-progress" id="topProgress" aria-hidden="true"><div class="top-progress-bar"></div></div>
<header class="topbar">
  <div class="brand-cluster">
    <div class="brand-mark" aria-hidden="true">${FAVICON_SVG}</div>
    <h1 class="brand-title" id="boardTitle">${safeTitle}</h1>
    <button type="button" class="version-pill mono" id="boardVersionBadge" title="当前版本 v0.6.45 · 点击查看更新方式">v0.6.45</button>
    <span class="sync-pill">
      <span class="sync-dot" id="syncDot"></span>
      <span id="updatedLine">--:--</span>
      <span class="sync-sep" aria-hidden="true">·</span>
      <select class="refresh-select" id="autoRefreshSelect" data-compact="true" aria-label="自动刷新间隔" title="自动刷新间隔">
        <option value="5">5s</option>
        <option value="10">10s</option>
        <option value="15">15s</option>
        <option value="30" selected>30s</option>
        <option value="60">1m</option>
        <option value="300">5m</option>
        <option value="0">关闭</option>
      </select>
      <button class="icon-refresh" id="refreshBtn" title="Refresh" aria-label="Refresh">
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.2H10.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    </span>
  </div>

  <div class="header-controls">
    <div class="range-picker" id="rangePicker">
      <button type="button" class="range-trigger" id="rangeTrigger" aria-haspopup="dialog" aria-expanded="false">
        <svg class="range-ico" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2" y="3.2" width="12" height="10.8" rx="2" stroke="currentColor" stroke-width="1.4"/>
          <path d="M2 6.5H14M5.3 1.8V4.2M10.7 1.8V4.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
        </svg>
        <span class="range-label" id="rangeLabel">今日</span>
        <span class="range-dates mono" id="rangeDates"></span>
        <svg class="range-chev" width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4.5 6.5L8 10L11.5 6.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <div class="range-popover" id="rangePopover" role="dialog" aria-label="Date range">
        <div class="range-presets" id="periodPresets">
          <div class="range-presets-title" id="rangePresetsTitle">快捷范围</div>
          <button type="button" data-p="today" class="active" data-i18n="today">今日</button>
          <button type="button" data-p="yesterday" id="presetYesterdayBtn">昨日</button>
          <button type="button" data-p="7d" data-i18n="week">近 7 天</button>
          <button type="button" data-p="cycle" data-i18n="cycle">本周期</button>
          <button type="button" data-p="30d" data-i18n="days30">30 天</button>
        </div>
        <div class="range-cal">
          <div class="cal-head">
            <button type="button" class="cal-nav-btn" id="calPrevBtn" aria-label="Previous month">‹</button>
            <span class="cal-month-title mono" id="calMonthTitle"></span>
            <button type="button" class="cal-nav-btn" id="calNextBtn" aria-label="Next month">›</button>
          </div>
          <div class="cal-weekdays" id="calWeekdays"></div>
          <div class="cal-days" id="calDays"></div>
          <div class="cal-foot">
            <span class="cal-summary mono" id="calSummary"></span>
            <button type="button" class="btn btn-primary btn-sm" id="calApplyBtn">应用</button>
          </div>
        </div>
      </div>
    </div>
    <div class="seg-group" id="sourceFilter">
      <button data-src="all" class="active" data-i18n="srcAll">全部</button>
      <button data-src="desktop" data-i18n="srcIde">桌面 IDE</button>
      <button data-src="cli">CLI</button>
    </div>
  </div>

  <div class="header-actions">
    <button class="btn" id="guideBtn" data-i18n="guideBtn">加入指南</button>
    <button class="btn" id="exportCsvBtn">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.5V10M8 10L5 7.2M8 10L11 7.2M2.5 11.5V12.8C2.5 13.2 2.8 13.5 3.2 13.5H12.8C13.2 13.5 13.5 13.2 13.5 12.8V11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span data-i18n="exportCsv">导出 CSV</span>
    </button>
    <button class="btn btn-ghost" id="langBtn">EN</button>
    <button class="btn btn-ghost" id="themeBtn" aria-label="Toggle theme"></button>
    <a class="btn btn-ghost" id="githubNavBtn" href="https://github.com/xy-tuoren/agy-family" target="_blank" rel="noopener noreferrer" title="GitHub · xy-tuoren/agy-family" aria-label="GitHub repository">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/>
      </svg>
    </a>
    <button class="btn btn-primary" id="adminBtn" data-i18n="admin">家庭组管理</button>
  </div>
</header>

<main class="shell" id="app">
  <!-- Optional Single-Line Reconciliation Notice -->
  <div class="callout" id="reconcileBanner"></div>
  <div class="callout" role="status" id="coverageBanner"></div>

  <!-- Row 1: 4 Crisp Cursor Metric Cards -->
  <section class="kpi-grid">
    <button type="button" class="kpi-card clickable" id="masterQuotaBtn">
      <div class="kpi-head">
        <span id="kpiMasterTitle" data-i18n="kpiMaster">主号订阅额度</span>
        <span id="kpiMasterMeta" class="mono" style="font-size:11px;color:var(--primary)" data-i18n="bindMasterLink">立即同步</span>
      </div>
      <div id="kpiMasterBody">
        <div class="kpi-val-row"><div class="kpi-val">—</div></div>
      </div>
      <div class="kpi-sub mono" id="kpiMasterSub"></div>
    </button>

    <div class="kpi-card">
      <div class="kpi-head">
        <span id="heroEyebrow" data-i18n="heroSpend">今日家庭组总用量</span>
        <span class="mono" id="heroPacingReset" style="color:var(--muted)"></span>
      </div>
      <div class="kpi-val-row">
        <div class="kpi-val" id="heroTotalUsd">0 Tokens</div>
        <span class="delta-badge mono" id="heroDeltaBadge" style="display:none"></span>
      </div>
      <div class="kpi-sub mono" id="heroCapContext"></div>
    </div>

    <div class="kpi-card">
      <div class="kpi-head">
        <span data-i18n="kpiQuota">配额状态</span>
        <span class="mono" id="kpiSeatsBadge">0 / 6</span>
      </div>
      <div class="kpi-val-row" id="kpiQuotaMain"></div>
      <div class="kpi-sub" id="kpiQuotaSub"></div>
    </div>

    <div class="kpi-card">
      <div class="kpi-head">
        <span data-i18n="kpiCache">缓存命中与端侧</span>
        <span class="mono" id="kpiClientSplit"></span>
      </div>
      <div class="kpi-val-row">
        <div class="kpi-val" id="kpiCacheVal">—</div>
      </div>
      <div class="kpi-sub mono" id="kpiCacheSub"></div>
    </div>
  </section>

  <!-- Row 2: Left Member Ledger + Right Telemetry Stack -->
  <section class="workspace-grid">
    <div class="panel-card">
      <div class="panel-load-line" aria-hidden="true"></div>
      <div class="panel-head">
        <div class="panel-title-wrap">
          <h2 class="panel-h2" data-i18n="membersPanelTitle">成员配额与已上报用量</h2>
          <span class="panel-caption" id="rulesLine"></span>
        </div>
      </div>
      <div class="ribbon-strip" id="ribbonStrip">
        <div class="ribbon-track" id="shareRibbon"></div>
        <div class="legend-list" id="shareLegend"></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr id="memberTableHead">
              <th class="sortable" data-sort="active"><span data-i18n="colMember">家庭成员</span><span class="sort-ind"></span></th>
              <th class="col-cap sortable" data-sort="cap"><span data-i18n="colCap">分配份额与进度</span><span class="sort-ind"></span></th>
              <th class="col-share c sortable active-sort" data-sort="usd"><span data-i18n="colUsd">已上报用量占比</span><span class="sort-ind">↓</span></th>
              <th class="col-tok c sortable" data-sort="tokens"><span data-i18n="colTokens">Tokens / 轮次</span><span class="sort-ind"></span></th>
              <th class="col-model c" data-i18n="colMix">主要模型与端</th>
            </tr>
          </thead>
          <tbody id="memberRows"></tbody>
        </table>
      </div>
    </div>

    <div class="telemetry-col">
      <div class="panel-card">
        <div class="panel-load-line" aria-hidden="true"></div>
        <div class="panel-head">
          <div style="display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap;min-width:0">
            <h2 class="panel-h2" id="chartHeading" data-i18n="hourlyTitle">最近 24 小时用量占比节律</h2>
            <button type="button" id="telemetryFocusChip" class="focus-chip" style="display:none"></button>
          </div>
          <div class="seg-group" id="chartModeTabs">
            <button data-mode="hourly" class="active" data-i18n="chart24h">24 小时</button>
            <button data-mode="daily" data-i18n="chartDaily">按日走势</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="svg-wrap">
            <div class="chart-tip mono" id="chartTip"></div>
            <svg class="svg-chart" id="hourlyChart" viewBox="0 0 560 150"></svg>
          </div>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-head">
          <h2 class="panel-h2" data-i18n="modelTitle">模型使用占比</h2>
          <span class="panel-caption" id="modelSubCaption" data-i18n="modelSub">三级缓存定价 · 金额仅作参考</span>
        </div>
        <div class="panel-body">
          <div class="model-list" id="modelList"></div>
          <div id="tokenMixBar"></div>
        </div>
      </div>
    </div>
  </section>

  <footer class="foot">
    <span data-i18n="privacyNote">隐私承诺：客户端仅只读扫描本地 SQLite 数值元数据，绝不上传 Prompt、代码、文件路径或 Google 凭据。</span>
    <span class="foot-right mono">
      <a class="foot-link" id="footerGithubLink" href="https://github.com/xy-tuoren/agy-family" target="_blank" rel="noopener noreferrer">GitHub</a>
      <span aria-hidden="true">·</span>
      <span id="footerVersion">agy-family v0.6.45 · MIT</span>
    </span>
  </footer>
</main>

<!-- Onboarding Guide Modal -->
<div class="overlay" id="guideOverlay">
  <div class="modal-card">
    <div class="modal-head">
      <h2 data-i18n="guideTitle">30 秒加入家庭组（零隐私泄露）</h2>
      <button class="btn btn-ghost btn-icon" id="closeGuide" title="Close" aria-label="Close">✕</button>
    </div>
    <div id="guideBody"></div>
  </div>
</div>

<!-- Cursor Settings-Style 2-Pane Family Manager Modal -->
<div class="overlay" id="adminOverlay">
  <div class="settings-modal is-locked" id="adminModal">
    <aside class="settings-sidebar" id="adminSidebar">
      <div>
        <div class="sidebar-head">
          <div class="sidebar-title" data-i18n="adminPanel">家庭组管理</div>
          <div class="sidebar-sub mono" id="memberSeatsHint">Google Family · max 6</div>
        </div>
        <nav class="sidebar-nav" id="adminTabs">
          <button data-tab="members" class="active"><span data-i18n="tabMembers">家庭成员</span></button>
          <button data-tab="master"><span data-i18n="tabMaster">主号订阅</span></button>
          <button data-tab="rules"><span data-i18n="tabRules">配额与规则</span></button>
          <button data-tab="notify"><span data-i18n="tabNotify">通知设置</span></button>
          <button data-tab="audit"><span data-i18n="tabAudit">防篡改审计</span></button>
        </nav>
      </div>
      <div>
        <button class="btn btn-sm" id="adminLockBtn" style="width:100%;display:none" data-i18n="lock">锁定退出</button>
        <div class="sidebar-ver mono" id="adminSidebarVersion">v0.6.45</div>
      </div>
    </aside>

    <div class="settings-main">
      <div class="settings-topbar">
        <span class="settings-pane-title" id="adminActiveTitle" data-i18n="adminPanel">家庭组管理</span>
        <button class="btn btn-ghost btn-icon" id="closeAdmin" title="Close" aria-label="Close">✕</button>
      </div>

      <div id="adminAuthBox" class="settings-body">
        <div class="admin-auth-card">
          <div style="font-size:15px;font-weight:600;margin-bottom:6px" data-i18n="unlockHead">解锁家庭组管理控制台</div>
          <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px" data-i18n="adminKeyLbl">输入部署时生成的管理员密钥 (AGY_FAMILY_ADMIN_KEY)</div>
          <div class="field">
            <input type="password" id="adminKeyInput" class="mono" placeholder="adm_..." />
          </div>
          <button class="btn btn-primary" id="adminLoginBtn" data-i18n="unlock">解锁控制台</button>
          <div id="adminAuthErr" class="msg-line" style="color:var(--danger)"></div>
        </div>
      </div>

      <div id="adminLoadingBox" class="admin-loading-box" role="status" aria-live="polite">
        <span class="inline-spin" aria-hidden="true"></span>
        <span id="adminLoadingText">正在加载家庭组管理数据...</span>
      </div>

      <div id="adminContent" class="settings-body" style="display:none">
        <!-- Tab 1: Members -->
        <div class="tab-pane active" id="pane-members">
          <div class="sec-h" data-i18n="addMember">添加家庭成员</div>
          <div class="row-2">
            <div class="field"><label data-i18n="name">成员姓名 / 昵称</label><input id="newMemberName" placeholder="如：小明" /></div>
            <div class="field">
              <label data-i18n="roleLbl">家庭组角色</label>
              <select id="newMemberRole">
                <option value="member" data-i18n="roleMember">家庭成员</option>
                <option value="manager" data-i18n="roleManager">家庭组管理员</option>
              </select>
            </div>
          </div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="color">标识色</label>
              <div class="color-row">
                <div class="color-dots" id="colorPresets">
                  <button type="button" class="color-dot active" data-pick-color="#f54e00" style="background:#f54e00" aria-label="Cursor Orange"></button>
                  <button type="button" class="color-dot" data-pick-color="#1f8a65" style="background:#1f8a65" aria-label="Emerald"></button>
                  <button type="button" class="color-dot" data-pick-color="#3b7dd8" style="background:#3b7dd8" aria-label="Cobalt"></button>
                  <button type="button" class="color-dot" data-pick-color="#8b5cf6" style="background:#8b5cf6" aria-label="Violet"></button>
                  <button type="button" class="color-dot" data-pick-color="#c08532" style="background:#c08532" aria-label="Gold"></button>
                  <button type="button" class="color-dot" data-pick-color="#cf2d56" style="background:#cf2d56" aria-label="Crimson"></button>
                </div>
                <span class="color-sep"></span>
                <span class="color-custom" title="Custom color"><input id="newMemberColor" type="color" value="#f54e00" /></span>
              </div>
            </div>
            <div class="field">
              <label data-i18n="quotaPctLbl">配额比例 (%) · 留空自动均分</label>
              <input id="newQuotaPct" class="mono" type="number" min="1" max="100" step="0.5" placeholder="留空 = 自动均分剩余份额" />
            </div>
          </div>
          <div class="field">
            <label data-i18n="emailLbl">家庭组 Google 邮箱（选填 · 默认在看板展示，可在规则中开启脱敏遮挡；切其他号自动免计）</label>
            <input id="newMemberEmail" class="mono" type="email" autocomplete="off" placeholder="如：alice@gmail.com（留空则不校验账号，服务端绝不存明文）" />
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" id="createMemberBtn" data-i18n="genInvite">创建成员并生成邀请码</button>
            <span id="quotaAllocHint" class="mono" style="font-size:11.5px;color:var(--muted)"></span>
            <span id="createMemberErr" style="font-size:12px;color:var(--danger)"></span>
          </div>
          <div id="newInviteOut" style="display:none" class="invite-box mono"></div>

          <div class="sec-h" data-i18n="memberList">已添加成员</div>
          <div id="adminMemberList"></div>
        </div>

        <!-- Tab 2: Master Subscription Quota -->
        <div class="tab-pane" id="pane-master">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
            <div class="sec-h" data-i18n="masterQuotaHead" style="margin:0">主号实时订阅额度</div>
            <button type="button" class="btn btn-sm btn-danger" id="clearMasterQuotaBtn" style="display:none" data-i18n="clearMasterQuota">清除记录</button>
          </div>
          <div id="adminMasterQuotaView"></div>

          <div class="sec-h" data-i18n="masterQuickSyncHead">立即同步订阅额度</div>
          <div class="guide-card" style="margin-bottom:0">
            <div style="font-size:12px;color:var(--body);line-height:1.55" id="masterCliGuideDesc">
              已加入家庭组的成员（桌面 IDE 与 CLI 通用）会在每次自动同步时随用量一并上传 5h / 每周订阅余量，并按「配额与规则」中的同步间隔自动刷新。如需立刻强制刷新并上传，在任意已加入电脑运行：
            </div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:8px">
              <div class="code-block mono" style="flex:1;margin:0" id="masterCliCmd">agy-family sync --refresh-quota</div>
              <button type="button" class="btn" id="copyMasterCmdBtn" style="flex-shrink:0" data-i18n="copyCmd">复制</button>
            </div>
          </div>
        </div>

        <!-- Tab 3: Rules & Notifications -->
        <div class="tab-pane" id="pane-rules">
          <div style="font-size:12px;color:var(--body);background:var(--canvas-soft);border:1px solid var(--hairline);border-radius:var(--r-md);padding:9px 12px;margin-bottom:12px;line-height:1.5" data-i18n="rulesNote">
            遵循 Google 家庭组规则（最多 6 人：1 位主号 + 最多 5 位家庭成员）。成员总额 100%：支持手动指定单人比例，未指定成员自动继承剩余份额；限额随主号周额度重置自动归零，历史用量永久保留。
          </div>
          <div class="field"><label data-i18n="boardNameLbl">家庭组看板名称</label><input id="setBoardTitle" /></div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="syncIntervalLbl">组员同步间隔（秒）</label>
              <input id="setSyncInterval" class="mono" type="number" min="15" max="3600" step="1" />
            </div>
            <div class="field">
              <label data-i18n="syncIntervalHintLbl">同步说明</label>
              <div id="syncIntervalHint" style="font-size:12px;color:var(--body);line-height:1.45;min-height:34px;display:flex;align-items:center" data-i18n="syncIntervalHint">Stop hook 与 sync --watch 共用（最低 15 秒）。用量和订阅额度同一次上传，未同步前默认 180 秒。</div>
            </div>
          </div>
          <div class="field">
            <label data-i18n="accessModeLbl">看板访问权限</label>
            <select id="setAccessMode">
              <option value="cli-only">仅限 CLI / 成员登录（推荐 · 零密码 · agy-family open）</option>
              <option value="public">公开只读（知道网址即可查看看板）</option>
            </select>
          </div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="maskEmailLbl">页面邮箱显示</label>
              <select id="setMaskEmail">
                <option value="true">默认脱敏（如 xy***@gmail.com）</option>
                <option value="false">向看板访问者显示完整邮箱</option>
              </select>
            </div>
            <div class="field">
              <label data-i18n="maskIpLbl">页面 IP 显示</label>
              <select id="setMaskIp">
                <option value="true">默认脱敏（如 104.233.*.*）</option>
                <option value="false">向看板访问者显示完整 IP</option>
              </select>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;margin-bottom:10px;border-radius:var(--r-md);background:var(--canvas-soft);border:1px solid var(--hairline);flex-wrap:wrap">
            <div style="min-width:0;flex:1 1 260px">
              <div style="font-size:12px;font-weight:600;color:var(--ink)" data-i18n="pricingTierLbl">三级缓存定价（自定义 → models.dev / LiteLLM 实时同步 → 内置兜底）</div>
              <div id="pricingCacheStatus" class="mono" style="font-size:11px;color:var(--muted);margin-top:2px;line-height:1.4">—</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0">
              <button type="button" class="btn btn-sm" id="togglePricingEditorBtn">查看 / 自定义单价</button>
              <button type="button" class="btn btn-sm" id="syncPricingBtn" data-i18n="syncPricingBtn">同步最新定价</button>
            </div>
          </div>

          <div id="pricingEditorBox" class="pricing-editor">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <input id="pricingSearchInput" placeholder="搜索模型（如 gemini-4 / opus / flash）" style="flex:1;min-width:160px;height:30px;padding:0 9px;font-size:12px;border-radius:6px;border:1px solid var(--hairline-strong);background:var(--canvas-soft);color:var(--ink)" />
              <span class="mono" style="font-size:11px;color:var(--muted)">$/1M · In / Out / Cache</span>
            </div>
            <div id="pricingEditorList" class="pricing-list"></div>
          </div>

          <details class="adv-details" id="advancedRulesDetails">
            <summary id="advancedRulesSummary">高级设置（时区 / 预警 / 离线 / 最低版本门禁 / 查看密码）</summary>
            <div class="adv-details-body">
              <div class="row-2">
                <div class="field"><label data-i18n="warnPct">份额预警比例 (%)</label><input id="setWarnPct" class="mono" type="number" min="10" max="100" /></div>
                <div class="field"><label data-i18n="offlineHrs">离线判定 (h)</label><input id="setOfflineHrs" class="mono" type="number" min="1" max="720" /></div>
              </div>
              <div class="row-2">
                <div class="field">
                  <label data-i18n="tzLbl">统计时区</label>
                  <select id="setTimezone">
                    <option value="480">UTC+8 (北京 / 新加坡 / 香港)</option>
                    <option value="540">UTC+9 (东京 / 首尔)</option>
                    <option value="0">UTC+0 (伦敦 / UTC)</option>
                    <option value="-300">UTC-5 (美东 EST)</option>
                    <option value="-480">UTC-8 (美西 PST)</option>
                    <option value="60">UTC+1 (中欧 CET)</option>
                  </select>
                </div>
                <div class="field">
                  <label data-i18n="viewKeyLbl">家庭组查看密码（留空公开）</label>
                  <input id="setViewKey" class="mono" placeholder="留空不加密" />
                </div>
              </div>
              <div class="field">
                <label data-i18n="minClientVerLbl">最低客户端版本门禁（留空不限制 · 防降级绕过检测）</label>
                <input id="setMinClientVer" class="mono" placeholder="例如 0.6.45（低于该版本的同步将被拒收并提示升级）" />
              </div>
            </div>
          </details>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;align-items:center">
            <button class="btn btn-primary" id="saveSettingsBtn" data-i18n="save">保存配置</button>
            <span id="settingsMsg" class="msg-line" style="margin:0;color:var(--good)"></span>
          </div>
        </div>

        <!-- Tab 4: Notification Settings -->
        <div class="tab-pane" id="pane-notify">
          <div style="font-size:12px;color:var(--body);background:var(--canvas-soft);border:1px solid var(--hairline);border-radius:var(--r-md);padding:9px 12px;margin-bottom:12px;line-height:1.5" id="notifyIntro" data-i18n="notifyIntro">
            配置飞书、钉钉、企业微信、Telegram、Discord 或自定义 HTTPS Webhook，在成员配额预警/超额、主号周额度偏低、成员离线或触发防篡改告警时自动推送群通知。
          </div>
          <div class="sec-h" style="margin-top:0" data-i18n="notifySubhead">群通知（Webhook）</div>
          <div class="row-2">
            <div class="field">
              <label data-i18n="webhookTypeLbl">平台</label>
              <select id="setWebhookType">
                <option value="auto">自动识别</option>
                <option value="feishu">飞书 / Lark</option>
                <option value="dingtalk">钉钉</option>
                <option value="wecom">企业微信</option>
                <option value="telegram">Telegram</option>
                <option value="discord">Discord</option>
                <option value="generic">Generic JSON</option>
              </select>
            </div>
            <div class="field"><label>HTTPS Webhook URL</label><input id="setWebhookUrl" class="mono" placeholder="https://..." /></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;margin-bottom:14px;align-items:center">
            <button type="button" class="btn btn-primary" id="saveNotifyBtn" data-i18n="saveNotify">保存通知设置</button>
            <button type="button" class="btn" id="testWebhookBtn" data-i18n="testWebhook">发送测试通知</button>
            <span id="notifyMsg" class="msg-line" style="margin:0;color:var(--good)"></span>
          </div>

          <div class="sec-h" data-i18n="alertsTitle">近期通知记录</div>
          <div id="adminAlertsList" class="log-list"></div>
        </div>

        <!-- Tab 5: Integrity Audit -->
        <div class="tab-pane" id="pane-audit">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
            <div class="sec-h" data-i18n="integrityTitle" style="margin:0">防篡改审计与离线巡检</div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm" id="checkOfflineBtn" data-i18n="checkOffline">立即检查离线</button>
              <button class="btn btn-sm btn-danger" id="clearIntegrityBtn" data-i18n="clearIntegrity">清空记录</button>
            </div>
          </div>
          <div id="offlineCheckMsg" class="msg-line" style="margin-top:0;margin-bottom:8px;color:var(--primary)"></div>
          <div id="adminAuditDiag"></div>
          <div id="adminIntegrityList" class="log-list"></div>
        </div>
      </div>
    </div>
  </div>
</div>

<div class="cselect-menu" id="agfSelectMenu" role="listbox" aria-hidden="true"></div>

<div class="confirm-overlay" id="confirmOverlay" role="dialog" aria-modal="true" aria-labelledby="confirmTitle">
  <div class="confirm-card">
    <div class="confirm-head">
      <div class="confirm-ico" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
          <path d="M8 6.4V9.5M8 11.4V11.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </div>
      <div>
        <div class="confirm-title" id="confirmTitle">确认操作</div>
        <div class="confirm-msg" id="confirmMsg"></div>
      </div>
    </div>
    <div class="confirm-actions">
      <button type="button" class="btn btn-sm" id="confirmCancelBtn">取消</button>
      <button type="button" class="btn btn-sm btn-danger" id="confirmOkBtn">确认</button>
    </div>
  </div>
</div>

<div class="toast" id="toast" role="status" aria-live="polite"><span class="toast-dot"></span><span id="toastText"></span></div>

<script>
const formatPendingWindow = ${formatPendingWindow.toString()};
const I18N = {
  zh: {
    today: '今日', week: '近 7 天', cycle: '本周期', days30: '30 天',
    srcAll: '全部', srcIde: '桌面 IDE', chart24h: '24 小时', chartDaily: '按日走势',
    guideBtn: '加入指南', admin: '家庭组管理', exportCsv: '导出 CSV', lock: '锁定退出',
    heroSpend: '家庭组总用量', kpiQuota: '配额状态', kpiCache: '缓存命中与端侧', kpiMaster: '主号订阅额度', bindMasterLink: '立即同步',
    membersPanelTitle: '成员配额与已上报用量',
    colMember: '家庭成员', colCap: '分配份额与进度', colUsd: '已上报用量占比', colTokens: 'Tokens / 轮次', colMix: '主要模型与端',
    reportedShareHelp: '按当前筛选范围内已上报用量的参考费用计算。',
    hourlyTitle: '最近 24 小时用量占比节律',
    modelTitle: '模型使用占比', modelSub: '三级缓存定价 · 金额仅作参考',
    pricingTierLbl: '三级缓存定价（自定义 → models.dev / LiteLLM 24h 缓存 → 内置兜底）',
    syncPricingBtn: '同步最新定价',
    privacyNote: '隐私承诺：客户端仅只读扫描本地 SQLite 数值元数据，绝不上传 Prompt、代码、文件路径或 Google 凭据。',
    ok: '份额内', warn: '略超份额', over: '超出份额', online: '在线', offline: '离线', never: '尚未同步',
    adminPanel: '家庭组管理', unlockHead: '解锁家庭组管理控制台',
    adminKeyLbl: '输入部署时生成的管理员密钥 (AGY_FAMILY_ADMIN_KEY)', unlock: '解锁控制台',
    tabMembers: '家庭成员', tabMaster: '主号订阅', tabRules: '配额与规则', tabNotify: '通知设置', tabAudit: '防篡改审计',
    addMember: '添加家庭成员', name: '成员姓名 / 昵称', roleLbl: '家庭组角色', roleMember: '家庭成员', roleManager: '主号（家庭组管理员）',
    roleManagerShort: '主号', color: '标识色',
    quotaPctLbl: '配额比例 (%) · 留空自动均分',
    emailLbl: '家庭组 Google 邮箱（选填 · 默认在看板展示，可在规则中开启脱敏遮挡；切其他号自动免计）',
    acctVerified: '✓ 家庭组号', acctMismatch: '非家庭组号 · 免计', acctPending: '待核验',
    genInvite: '创建成员并生成邀请码', memberList: '已添加成员',
    masterQuotaHead: '主号实时订阅额度', clearMasterQuota: '清除记录',
    masterQuickSyncHead: '立即同步订阅额度', copyCmd: '复制',
    rulesNote: '遵循 Google 家庭组规则（最多 6 人：1 位主号 + 最多 5 位家庭成员）。成员总额 100%：支持手动指定单人比例，未指定成员自动继承剩余份额；限额随主号周额度重置自动归零，历史用量永久保留。',
    boardNameLbl: '家庭组看板名称', accessModeLbl: '看板访问权限',
    maskEmailLbl: '页面邮箱显示', maskIpLbl: '页面 IP 显示',
    warnPct: '份额预警比例 (%)', offlineHrs: '离线判定 (h)',
    syncIntervalLbl: '组员同步间隔（秒）',
    syncIntervalHintLbl: '同步说明',
    syncIntervalHint: 'Stop hook 与 sync --watch 共用（最低 15 秒）。用量和订阅额度同一次上传，未同步前默认 180 秒。',
    tzLbl: '统计时区',
    viewKeyLbl: '家庭组查看密码（留空则公开，新邀请码自动携带）',
    minClientVerLbl: '最低客户端版本门禁（留空不限制 · 防降级绕过检测）',
    notifySubhead: '群通知（Webhook）', webhookTypeLbl: '平台',
    notifyIntro: '配置飞书、钉钉、企业微信、Telegram、Discord 或自定义 HTTPS Webhook，在成员配额预警/超额、主号周额度偏低、成员离线或触发防篡改告警时自动推送群通知。',
    saveNotify: '保存通知设置',
    integrityTitle: '防篡改审计与离线巡检', checkOffline: '立即检查离线', clearIntegrity: '清空记录',
    alertsTitle: '近期通知记录',
    save: '保存配置', testWebhook: '发送测试通知', edit: '编辑', pause: '停用', resume: '恢复',
    rotate: '重置码', del: '移除', saveMember: '保存', cancel: '取消',
    copyInvite: '复制邀请码', copied: '已复制', pausedTag: '已停用',
    guideTitle: '30 秒加入家庭组（零隐私泄露）',
  },
  en: {
    today: 'Today', week: '7 days', cycle: 'Cycle', days30: '30 days',
    srcAll: 'All', srcIde: 'IDE', chart24h: '24h', chartDaily: 'Daily',
    guideBtn: 'How to join', admin: 'Manage family', exportCsv: 'Export CSV', lock: 'Lock',
    heroSpend: 'Family group usage', kpiQuota: 'Quota status', kpiCache: 'Cache & clients', kpiMaster: 'Master subscription', bindMasterLink: 'Sync now',
    membersPanelTitle: 'Member quotas & reported usage',
    colMember: 'Family member', colCap: 'Quota & progress', colUsd: 'Share of reported usage', colTokens: 'Tokens / steps', colMix: 'Primary model & client',
    reportedShareHelp: 'Calculated from the reference cost of usage reported in this view.',
    hourlyTitle: '24-hour usage share rhythm',
    modelTitle: 'Model usage share', modelSub: '3-tier pricing · USD as ref',
    pricingTierLbl: '3-Tier Pricing (Custom → models.dev / LiteLLM 24h cache → Built-in)',
    syncPricingBtn: 'Sync live pricing',
    privacyNote: 'Privacy guarantee: clients read only numeric SQLite stats — zero prompts, code, paths, or Google tokens leave your device.',
    ok: 'Balanced', warn: 'Above share', over: 'Over share', online: 'Online', offline: 'Offline', never: 'No sync yet',
    adminPanel: 'Family manager', unlockHead: 'Unlock Family Group Console',
    adminKeyLbl: 'Enter your manager secret (AGY_FAMILY_ADMIN_KEY)', unlock: 'Unlock console',
    tabMembers: 'Members', tabMaster: 'Master quota', tabRules: 'Quotas & rules', tabNotify: 'Notifications', tabAudit: 'Integrity audit',
    addMember: 'Add family member', name: 'Name', roleLbl: 'Role', roleMember: 'Family member', roleManager: 'Master (Family Manager)',
    roleManagerShort: 'Master', color: 'Color',
    quotaPctLbl: 'Quota share (%) · blank = auto-equal',
    emailLbl: 'Family Google email (optional · shown on board unless masking is enabled; skips non-family accounts)',
    acctVerified: '✓ Family acct', acctMismatch: 'Other acct · paused', acctPending: 'Acct pending',
    genInvite: 'Add member & generate invite', memberList: 'Current members',
    masterQuotaHead: 'Live Master Subscription Quota', clearMasterQuota: 'Clear',
    masterQuickSyncHead: 'Sync Quota Now', copyCmd: 'Copy',
    rulesNote: 'Follows Google Family Group rules (up to 6: 1 master + 5 members). Total share is 100%: pin custom % per member and unassigned members auto-inherit the remainder; limits auto-reset with the master weekly quota while usage history stays recorded.',
    boardNameLbl: 'Board title', accessModeLbl: 'Board access mode',
    maskEmailLbl: 'Board email visibility', maskIpLbl: 'Board IP visibility',
    warnPct: 'Share warn %', offlineHrs: 'Offline hours',
    syncIntervalLbl: 'Member sync interval (seconds)',
    syncIntervalHintLbl: 'Sync interval',
    syncIntervalHint: 'Shared by Stop hook and sync --watch (min 15s). Usage and quota upload together; 180s until synced.',
    tzLbl: 'Timezone',
    viewKeyLbl: 'Family group view key (optional; auto-carried in new invites)',
    minClientVerLbl: 'Minimum client version gate (blank = unrestricted · blocks downgraded clients)',
    notifySubhead: 'Group notifications (Webhook)', webhookTypeLbl: 'Platform',
    notifyIntro: 'Configure Feishu, DingTalk, WeCom, Telegram, Discord, or a custom HTTPS webhook to receive quota warnings, low master quota alerts, offline reminders, and integrity events.',
    saveNotify: 'Save notification settings',
    integrityTitle: 'Integrity audit & offline check', checkOffline: 'Check offline now', clearIntegrity: 'Clear log',
    alertsTitle: 'Recent alerts',
    save: 'Save changes', testWebhook: 'Send test alert', edit: 'Edit', pause: 'Pause', resume: 'Resume',
    rotate: 'Rotate', del: 'Remove', saveMember: 'Save', cancel: 'Cancel',
    copyInvite: 'Copy invite', copied: 'Copied', pausedTag: 'Paused',
    guideTitle: 'Join family group in 30 seconds',
  },
};

let lang = localStorage.getItem('agf_lang') || (navigator.language?.startsWith('zh') ? 'zh' : 'en');
let theme = localStorage.getItem('agf_theme') || 'light';
let period = 'today';
let customFrom = '';
let customTo = '';
let boardTzOffsetMin = 480;
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();
let draftFrom = '';
let draftTo = '';
let hoverDay = '';
let sourceFilter = 'all';
let sortKey = 'usd';
let sortDir = 'desc';
let chartMode = 'hourly';
let chartModeManual = false;
let lastBoardData = null;
let adminKey = '';
try { sessionStorage.removeItem('agf_admin_key'); } catch {}
let isAdminSession = false;
function hasAdminAuth() {
  return Boolean(adminKey || isAdminSession);
}
let expandedMemberId = null;
let focusedMemberDetail = null;
let pinnedD7ByMember = {};
let latestInviteUri = '';
let adminMembersCache = [];
let adminPricingTable = [];
let adminCustomPricing = {};
let adminServerVersion = '';
let boardServerVersion = '';
let editingPriceId = '';
function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}
function renderClientVersionTag(kind, version, serverVer, opts) {
  const ver = String(version || '').trim();
  const kindLabel = kind === 'extension'
    ? (lang === 'zh' ? '插件' : 'IDE')
    : kind === 'cli'
      ? 'CLI'
      : '';
  if (!ver) {
    if (opts && opts.showUnknown) {
      return '<span class="ntag ntag-ver mono" style="opacity:.72" title="' + esc(lang === 'zh' ? '旧版本客户端尚未上报版本号，建议升级' : 'Version not reported by older client') + '">' + esc((kindLabel ? kindLabel + ' ' : '') + (lang === 'zh' ? '旧版' : 'old')) + '</span>';
    }
    return '';
  }
  const refVer = serverVer || boardServerVersion || adminServerVersion || '';
  const isOutdated = Boolean(refVer && compareSemver(ver, refVer) < 0);
  const txt = (kindLabel ? kindLabel + ' ' : '') + 'v' + ver + (isOutdated ? (lang === 'zh' ? ' 旧版' : ' old') : '');
  const tip = isOutdated
    ? (lang === 'zh'
        ? '当前 ' + (kindLabel || '客户端') + ' v' + ver + '，服务端已是 v' + refVer + '（可执行 agy-family update 一键更新）'
        : 'Running ' + (kindLabel || 'client') + ' v' + ver + '; server is v' + refVer + ' (run agy-family update)')
    : (lang === 'zh'
        ? '当前 ' + (kindLabel || '客户端') + ' 版本 v' + ver + (refVer ? '（已是最新）' : '')
        : 'Client ' + (kindLabel || '') + ' v' + ver + (refVer ? ' (latest)' : ''));
  return '<span class="ntag ' + (isOutdated ? 'ntag-warn' : 'ntag-ver') + ' mono" title="' + esc(tip) + '">' + esc(txt) + '</span>';
}
let lastBoardMembers = {};
let pendingAdminTab = '';
let currentAdminTab = 'members';
// Cursor DESIGN.md signature AI-timeline pastel palette for in-product visualizations
const CURSOR_TIMELINE_COLORS = ['#dfa88f', '#9fc9a2', '#9fbbe0', '#c0a8dd', '#c08532', '#a09c92'];

const searchParams = new URLSearchParams(location.search);
const searchKey = searchParams.get('key');
let urlKey = searchKey || localStorage.getItem('agf_view_key') || '';
if (searchKey) {
  localStorage.setItem('agf_view_key', searchKey);
  searchParams.delete('key');
  const nextQs = searchParams.toString();
  try {
    history.replaceState(null, '', location.pathname + (nextQs ? '?' + nextQs : '') + location.hash);
  } catch {}
}

const hashMeMatch = (location.hash || '').match(/me=([^&]+)/);
let myMemberId = hashMeMatch ? decodeURIComponent(hashMeMatch[1]) : (localStorage.getItem('agf_me_id') || '');
if (hashMeMatch) localStorage.setItem('agf_me_id', myMemberId);

function viewHeaders() {
  return urlKey ? { 'X-View-Key': urlKey } : {};
}

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  const tb = document.getElementById('themeBtn');
  if (tb) {
    tb.innerHTML = theme === 'dark'
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="4.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.8V5M12 19V21.2M4.8 4.8L6.4 6.4M17.6 17.6L19.2 19.2M2.8 12H5M19 12H21.2M4.8 19.2L6.4 17.6M17.6 6.4L19.2 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.2 14.5A8.2 8.2 0 0 1 9.5 3.8A8.5 8.5 0 1 0 20.2 14.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  }
}
applyTheme();

const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
const esc = (s) => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fmtUsd = (n) => '$' + (Number(n) || 0).toFixed(2);
const fmtPct = (pct, val) => (Number(val) > 0 && Number(pct) < 0.1 ? '<0.1%' : (Number(pct) || 0) + '%');
const fmtMoney = (n, cur) => {
  const sym = { USD: '$', CNY: '¥', EUR: '€', JPY: '¥' }[cur || 'USD'] || '$';
  const v = Number(n) || 0;
  return sym + (cur === 'JPY' ? Math.round(v) : v.toFixed(2));
};
const fmtTok = (n) => {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
};
const fmtAgo = (ts) => {
  if (!ts) return t('never');
  const diff = Math.max(0, Date.now() - ts);
  const m = Math.floor(diff / 60000);
  if (m < 1) return lang === 'zh' ? '刚刚' : 'just now';
  if (m < 60) return lang === 'zh' ? m + ' 分钟前' : m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return lang === 'zh' ? h + ' 小时前' : h + 'h ago';
  const d = Math.floor(h / 24);
  return lang === 'zh' ? d + ' 天前' : d + 'd ago';
};

let toastTimer = null;
function showToast(message, kind = 'ok') {
  const box = document.getElementById('toast');
  const txt = document.getElementById('toastText');
  if (!box || !txt) return;
  txt.textContent = message;
  box.className = 'toast show' + (kind === 'err' ? ' err' : '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.classList.remove('show');
  }, 2400);
}

async function copyText(str) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      // Fall through to legacy textarea selection copy.
    }
  }
  const ta = document.createElement('textarea');
  ta.value = str;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
  if (!ok) throw new Error('Clipboard unavailable');
  return true;
}

function updateAdminHeaderTitle() {
  const map = { members: 'tabMembers', master: 'tabMaster', rules: 'tabRules', notify: 'tabNotify', audit: 'tabAudit' };
  const el = document.getElementById('adminActiveTitle');
  if (el) el.textContent = hasAdminAuth() ? t(map[currentAdminTab] || 'adminPanel') : t('adminPanel');
}

function fmtResetCountdown(ms) {
  if (!ms || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '';
  const mins = Math.ceil(Number(ms) / 60000);
  if (mins < 60) return mins + 'm';
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  if (h < 24) return remM > 0 ? h + 'h' + remM + 'm' : h + 'h';
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? d + 'd' + remH + 'h' : d + 'd';
}

function fmtResetTimeShort(resetAtMs, withDate) {
  if (!resetAtMs || !Number.isFinite(Number(resetAtMs))) return '';
  const dt = new Date(Number(resetAtMs));
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  if (!withDate) return hh + ':' + mm;
  return (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + hh + ':' + mm;
}

function mqHealthCls(pct) {
  if (pct === null || pct === undefined) return '';
  const n = Number(pct);
  if (n <= 0.5) return 'limited';
  if (n <= 20) return 'low';
  return 'ok';
}

function applyI18n() {
  document.getElementById('langBtn').textContent = lang === 'zh' ? 'EN' : '中文';
  document.querySelector('th.col-share').title = t('reportedShareHelp');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.getAttribute('data-i18n');
    if (I18N[lang][k]) el.textContent = I18N[lang][k];
  });
  const pt = document.getElementById('rangePresetsTitle');
  if (pt) pt.textContent = lang === 'zh' ? '快捷范围' : 'Presets';
  const yb = document.getElementById('presetYesterdayBtn');
  if (yb) yb.textContent = lang === 'zh' ? '昨日' : 'Yesterday';
  const ab = document.getElementById('calApplyBtn');
  if (ab) ab.textContent = lang === 'zh' ? '应用' : 'Apply';
  const tpBtn = document.getElementById('togglePricingEditorBtn');
  if (tpBtn) tpBtn.textContent = lang === 'zh' ? '查看 / 自定义单价' : 'View / Edit rates';
  const advSum = document.getElementById('advancedRulesSummary');
  if (advSum) advSum.textContent = lang === 'zh' ? '高级设置（时区 / 预警 / 离线 / 最低版本门禁 / 查看密码）' : 'Advanced (Timezone / Warn / Offline / Min Version / View Key)';
  const mqDesc = document.getElementById('masterCliGuideDesc');
  if (mqDesc) {
    mqDesc.textContent = lang === 'zh'
      ? '已加入家庭组的成员（桌面 IDE 与 CLI 通用）会在每次自动同步时随用量一并上传 5h / 每周订阅余量，并按「配额与规则」中的同步间隔自动刷新。如需立刻强制刷新并上传，在任意已加入电脑运行：'
      : 'Enrolled members (Desktop IDE & CLI) automatically upload 5h / weekly subscription quota on each sync at the board sync interval. To force an immediate refresh right now, run on any enrolled machine:';
  }
  const arSel = document.getElementById('autoRefreshSelect');
  if (arSel) {
    arSel.title = lang === 'zh' ? '页面自动刷新间隔' : 'Auto-refresh interval';
    arSel.setAttribute('aria-label', arSel.title);
    const offOpt = arSel.querySelector('option[value="0"]');
    if (offOpt) offOpt.textContent = lang === 'zh' ? '关闭' : 'Off';
  }
  const rfBtn = document.getElementById('refreshBtn');
  if (rfBtn) rfBtn.title = lang === 'zh' ? '立即刷新' : 'Refresh now';
  const updLine = document.getElementById('updatedLine');
  if (updLine) {
    updLine.title = lang === 'zh'
      ? '页面最后拉取时间（成员端数据按「配额与规则」中的同步间隔上报）'
      : 'Last board refresh time (member devices upload on the configured sync interval)';
  }
  syncCustomSelects();
  updateRangeTriggerLabel(lastBoardData?.window || null);
  updateAdminHeaderTitle();
  syncDisplayedVersion(boardServerVersion || adminServerVersion || '0.6.45');
  renderGuideBody();
}

function syncDisplayedVersion(ver) {
  const clean = String(ver || '').replace(/^v/i, '').trim() || '0.6.45';
  const badge = document.getElementById('boardVersionBadge');
  if (badge) {
    badge.textContent = 'v' + clean;
    badge.title = lang === 'zh'
      ? '当前版本 v' + clean + ' · 点击查看成员更新方式'
      : 'Current version v' + clean + ' · Click for upgrade guide';
  }
  const foot = document.getElementById('footerVersion');
  if (foot) foot.textContent = 'agy-family v' + clean + ' · MIT';
  const sideVer = document.getElementById('adminSidebarVersion');
  if (sideVer) sideVer.textContent = (lang === 'zh' ? '当前版本 v' : 'Version v') + clean;
}

function renderGuideBody() {
  const el = document.getElementById('guideBody');
  if (!el) return;
  const curVer = String(boardServerVersion || adminServerVersion || '0.6.45').replace(/^v/i, '').trim();
  const upgradeCmd = 'agy-family update';
  if (lang === 'zh') {
    el.innerHTML =
      '<div class="guide-card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<strong>当前版本与一键升级</strong>' +
          '<span class="ntag ntag-good mono">v' + esc(curVer) + '</span>' +
        '</div>' +
        '<div style="color:var(--body);margin-top:6px;line-height:1.6">已加入的成员无需重新填邀请码，终端运行一行命令即可升级到最新版并自动刷新 <code>/family</code> 钩子与额度采集：</div>' +
        '<div style="display:flex;align-items:center;gap:8px;margin-top:8px">' +
          '<div class="code-block mono" style="flex:1;margin:0">' + esc(upgradeCmd) + '</div>' +
          '<button type="button" class="btn" id="copyUpgradeCmdBtn" style="flex-shrink:0">复制</button>' +
        '</div>' +
        '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">管理员如需连同云端看板一起升级，可执行 <code>agy-family update --server</code>。</div>' +
      '</div>' +
      '<div class="guide-card"><strong>统一 CLI 一行接入（Windows / macOS / Linux · 桌面 IDE 与 agy CLI 通用）</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">复制家庭组管理员发来的 1 行命令在终端执行（需 Node.js ≥ 22.13），即可同时托管本机 <strong>Antigravity 桌面版 IDE + agy CLI</strong>，开启对话级自动同步并全局注册 <code>/family</code> 零 Token 指令：</div>' +
      '<div class="code-block mono">npm i -g agy-family &amp;&amp; agy-family join "agyfam://join?d=..."</div>' +
      '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">在桌面 IDE 或 CLI 对话框随时输入 <code>/family</code>、<code>/family 7d</code>、<code>/family open</code>、<code>/family sync</code>、<code>/family audit</code>（0 Token 消耗）。</div></div>' +
      '<div class="guide-card"><strong>隐私承诺与非家庭组号自动免计</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">仅只读扫描本机对话的数值统计（按小时汇总 / 模型 / Token 计数），<strong>绝不上传 Prompt、代码、路径或 Google 凭据</strong>；若管理员绑定了家庭组邮箱 <code>SHA-256</code> 指纹，切到个人/工作号期间产生的用量会自动排除免计。</div></div>';
  } else {
    el.innerHTML =
      '<div class="guide-card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<strong>Current Version &amp; One-Command Upgrade</strong>' +
          '<span class="ntag ntag-good mono">v' + esc(curVer) + '</span>' +
        '</div>' +
        '<div style="color:var(--body);margin-top:6px;line-height:1.6">Existing members keep their credentials and do not need to re-join. Run one command to upgrade and automatically refresh <code>/family</code> hooks &amp; quota sync:</div>' +
        '<div style="display:flex;align-items:center;gap:8px;margin-top:8px">' +
          '<div class="code-block mono" style="flex:1;margin:0">' + esc(upgradeCmd) + '</div>' +
          '<button type="button" class="btn" id="copyUpgradeCmdBtn" style="flex-shrink:0">Copy</button>' +
        '</div>' +
        '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">Managers can run <code>agy-family update --server</code> to upgrade both the CLI and cloud board together.</div>' +
      '</div>' +
      '<div class="guide-card"><strong>Unified One-Line CLI Setup (Windows / macOS / Linux · Desktop IDE &amp; agy CLI)</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">Run the 1-line command from your family manager (requires Node.js ≥ 22.13) to cover both <strong>Antigravity Desktop IDE and agy CLI</strong>, enable per-turn delta sync, and register <code>/family</code> everywhere:</div>' +
      '<div class="code-block mono">npm i -g agy-family &amp;&amp; agy-family join "agyfam://join?d=..."</div>' +
      '<div style="color:var(--muted);font-size:11.5px;margin-top:6px">Type <code>/family</code>, <code>/family 7d</code>, <code>/family open</code>, <code>/family sync</code>, or <code>/family audit</code> anytime in IDE or CLI with 0 tokens.</div></div>' +
      '<div class="guide-card"><strong>Privacy &amp; Non-Family Account Auto-Skip</strong>' +
      '<div style="color:var(--body);margin-top:6px;line-height:1.6">Scans only local read-only SQLite numeric stats — never prompts, code, paths, or credentials. When a family email SHA-256 is bound, switching to any other Google account automatically skips non-family usage.</div></div>';
  }
  document.getElementById('copyUpgradeCmdBtn')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(upgradeCmd);
      showToast(lang === 'zh' ? '已复制升级命令' : 'Upgrade command copied');
    } catch {}
  });
}

let hasLoadedBoard = false;
let boardReqSeq = 0;
let detailReqSeq = 0;
let topProgressDoneTimer = null;
let fetchDimTimer = null;

function setTopProgress(loading) {
  const bar = document.getElementById('topProgress');
  if (!bar) return;
  if (topProgressDoneTimer) {
    clearTimeout(topProgressDoneTimer);
    topProgressDoneTimer = null;
  }
  if (loading) {
    bar.classList.remove('finishing');
    bar.classList.add('active');
  } else {
    bar.classList.add('finishing');
    topProgressDoneTimer = setTimeout(() => {
      bar.classList.remove('active', 'finishing');
    }, 220);
  }
}

function buildBoardQueryParams(includeSource) {
  const qs = new URLSearchParams({ period });
  if (period === 'custom' && customFrom) {
    qs.set('from', customFrom);
    qs.set('to', customTo || customFrom);
  }
  if (includeSource && sourceFilter !== 'all') qs.set('source', sourceFilter);
  return qs;
}

function clearTabLoadingSpinners() {
  document.querySelectorAll('.seg-group button.is-tab-loading, .range-trigger.is-tab-loading').forEach((b) => {
    b.classList.remove('is-tab-loading');
  });
}

async function withBtnLoading(btn, fn) {
  if (!btn) return fn();
  if (btn.classList.contains('btn-loading')) return;
  btn.classList.add('btn-loading');
  btn.setAttribute('aria-busy', 'true');
  const prevDisabled = btn.disabled;
  btn.disabled = true;
  try {
    return await fn();
  } finally {
    btn.classList.remove('btn-loading');
    btn.removeAttribute('aria-busy');
    btn.disabled = prevDisabled || btn.dataset.seatFull === '1';
  }
}

function triggerReveal(el) {
  if (!el) return;
  el.classList.remove('agf-reveal');
  void el.offsetWidth;
  el.classList.add('agf-reveal');
}

function renderInitialSkeleton() {
  const hero = document.getElementById('heroTotalUsd');
  if (hero) hero.innerHTML = '<span class="skel" style="width:140px;height:26px"></span>';
  const heroSub = document.getElementById('heroCapContext');
  if (heroSub) heroSub.innerHTML = '<span class="skel" style="width:128px;height:12px"></span>';
  const qMain = document.getElementById('kpiQuotaMain');
  if (qMain) qMain.innerHTML = '<span class="skel" style="width:88px;height:22px;border-radius:999px"></span>';
  const qSub = document.getElementById('kpiQuotaSub');
  if (qSub) qSub.innerHTML = '<span class="skel" style="width:116px;height:12px"></span>';
  const cVal = document.getElementById('kpiCacheVal');
  if (cVal) cVal.innerHTML = '<span class="skel" style="width:78px;height:26px"></span>';
  const cSub = document.getElementById('kpiCacheSub');
  if (cSub) cSub.innerHTML = '<span class="skel" style="width:108px;height:12px"></span>';
  const mBody = document.getElementById('kpiMasterBody');
  if (mBody) mBody.innerHTML = '<div style="display:flex;flex-direction:column;gap:6px;margin-top:4px"><span class="skel" style="width:100%;height:12px"></span><span class="skel" style="width:82%;height:12px"></span></div>';
  const mSub = document.getElementById('kpiMasterSub');
  if (mSub) mSub.innerHTML = '<span class="skel" style="width:98px;height:12px"></span>';

  const tbody = document.getElementById('memberRows');
  if (tbody) {
    tbody.innerHTML = [0, 1].map(() =>
      '<tr>' +
        '<td><div class="member-cell"><span class="skel" style="width:8px;height:8px;border-radius:50%"></span><div><div class="skel" style="width:110px;height:13px;margin-bottom:6px"></div><div class="skel" style="width:74px;height:10px"></div></div></div></td>' +
        '<td><div class="meter-box"><div class="skel" style="width:100%;height:10px;margin-bottom:6px"></div><div class="skel" style="width:100%;height:5px;border-radius:999px"></div></div></td>' +
        '<td class="c"><div class="skel" style="display:block;margin:0 auto 5px;width:46px;height:14px"></div><div class="skel" style="display:block;margin:0 auto;width:64px;height:10px"></div></td>' +
        '<td class="c"><div class="skel" style="display:block;margin:0 auto 5px;width:60px;height:14px"></div><div class="skel" style="display:block;margin:0 auto;width:76px;height:10px"></div></td>' +
        '<td class="c"><div class="skel" style="display:block;margin:0 auto 5px;width:120px;height:13px"></div><div class="skel" style="display:block;margin:0 auto;width:54px;height:10px"></div></td>' +
      '</tr>'
    ).join('');
  }
  const ml = document.getElementById('modelList');
  if (ml) {
    ml.innerHTML = [86, 48].map((w) =>
      '<div class="model-row">' +
        '<div class="model-top"><span class="skel" style="width:124px;height:12px"></span><span class="skel" style="width:74px;height:12px"></span></div>' +
        '<div class="model-bar-bg"><span class="skel" style="width:' + w + '%;height:5px;display:block"></span></div>' +
      '</div>'
    ).join('');
  }
}

let boardInFlight = false;
let boardAbortCtrl = null;
let boardAuthGated = false;

async function fetchBoard(opts) {
  const triggerBtn = opts && opts.triggerBtn ? opts.triggerBtn : null;
  const silent = Boolean(opts && opts.silent);
  if (silent && (boardInFlight || boardAuthGated)) return;
  if (!silent && boardAbortCtrl) {
    try { boardAbortCtrl.abort(); } catch {}
  }
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer);
    autoRefreshTimer = null;
  }

  const seq = ++boardReqSeq;
  const rfBtn = document.getElementById('refreshBtn');
  const dot = document.getElementById('syncDot');
  const shell = document.getElementById('app');
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const timeoutId = ctrl ? setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch {} }, 15000) : null;
  boardInFlight = true;
  boardAbortCtrl = ctrl;
  if (dot) dot.classList.add('fetching');

  if (!silent) {
    if (rfBtn) rfBtn.classList.add('spinning');
    setTopProgress(true);
    clearTabLoadingSpinners();
    if (triggerBtn) triggerBtn.classList.add('is-tab-loading');
    if (!hasLoadedBoard) {
      renderInitialSkeleton();
    } else if (shell) {
      if (fetchDimTimer) clearTimeout(fetchDimTimer);
      fetchDimTimer = setTimeout(() => {
        if (seq === boardReqSeq) shell.classList.add('is-fetching');
      }, 80);
    }
  }

  const qs = buildBoardQueryParams(true);
  try {
    const res = await fetch('/api/board?' + qs.toString(), {
      headers: viewHeaders(),
      redirect: 'error',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    if (seq !== boardReqSeq) return;
    if (res.status === 401 || res.status === 429) {
      boardAuthGated = true;
      const errJson = await res.json().catch(() => ({}));
      const authMode = errJson.authMode || 'view-key';
      if (authMode === 'cli-only') {
        const lockSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" style="color:var(--primary);margin-bottom:8px"><rect x="4" y="11" width="16" height="10" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
        document.getElementById('app').innerHTML =
          '<div class="gate">' + lockSvg +
            '<h2 style="font-size:17px;font-weight:600;margin:0">' + esc(lang === 'zh' ? '仅限家庭组成员访问' : 'Members-only family board') + '</h2>' +
            '<p style="color:var(--body);font-size:12.5px;line-height:1.6;margin:8px 0 14px">' +
              esc(lang === 'zh'
                ? '该看板已启用 CLI 零密码鉴权，无需输入密码。请在已加入家庭组的电脑终端执行：'
                : 'This board uses passwordless CLI authentication. Run the command below on any enrolled device:') +
            '</p>' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:14px">' +
              '<div class="code-block mono" style="flex:1;margin:0;text-align:left">agy-family open</div>' +
              '<button type="button" class="btn btn-primary" id="copyOpenCmdBtn" style="flex-shrink:0">' + esc(lang === 'zh' ? '复制' : 'Copy') + '</button>' +
            '</div>' +
            '<div style="font-size:11.5px;color:var(--muted);margin-bottom:14px">' +
              esc(lang === 'zh'
                ? '或手机临时访问：在电脑运行 agy-family open --link 生成一次性链接。'
                : 'On mobile? Run "agy-family open --link" on desktop for a 5-minute single-use link.') +
            '</div>' +
            '<details class="adv-details" style="text-align:left"><summary>' + esc(lang === 'zh' ? '管理员应急密钥解锁' : 'Manager emergency key unlock') + '</summary>' +
              '<div class="adv-details-body">' +
                '<div class="field"><input id="gateAdminKey" type="password" class="mono" placeholder="adm_..." /></div>' +
                '<button type="button" class="btn btn-sm btn-primary" id="gateAdminUnlockBtn">' + esc(lang === 'zh' ? '验证并进入' : 'Unlock') + '</button>' +
                '<div id="gateAdminErr" class="msg-line" style="color:var(--danger)"></div>' +
              '</div>' +
            '</details>' +
          '</div>';
        document.getElementById('copyOpenCmdBtn')?.addEventListener('click', async () => {
          try {
            await copyText('agy-family open');
            showToast(lang === 'zh' ? '已复制 agy-family open' : 'Copied agy-family open');
          } catch {}
        });
        document.getElementById('gateAdminUnlockBtn')?.addEventListener('click', async () => {
          const btn = document.getElementById('gateAdminUnlockBtn');
          const keyVal = (document.getElementById('gateAdminKey')?.value || '').trim();
          const errEl = document.getElementById('gateAdminErr');
          if (errEl) errEl.textContent = '';
          if (!keyVal) return;
          await withBtnLoading(btn, async () => {
            const r = await fetch('/api/auth/admin-session', {
              method: 'POST',
              credentials: 'same-origin',
              redirect: 'error',
              headers: { 'Content-Type': 'application/json', 'X-Admin-Key': keyVal, 'X-Requested-With': 'agy-family' },
              body: '{}',
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) {
              if (errEl) errEl.textContent = j.error || 'Invalid admin key';
              return;
            }
            location.reload();
          });
        });
        document.getElementById('gateAdminKey')?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') document.getElementById('gateAdminUnlockBtn')?.click();
        });
        return;
      }

      document.getElementById('app').innerHTML =
        '<div class="gate"><h2 style="font-size:16px;font-weight:600">' + esc(lang === 'zh' ? '需要家庭组查看密码' : 'Family group view key required') +
        '</h2><p style="color:var(--body);font-size:12.5px;margin:8px 0 14px">' +
        esc(res.status === 429 ? (errJson.error || 'Too many attempts, please retry shortly.') : (lang === 'zh' ? '该家庭组看板已开启查看密码保护。' : 'This board is protected by a shared view key.')) +
        '</p><div class="field"><input id="vk" type="password" class="mono" placeholder="View Key" /></div>' +
        '<button class="btn btn-primary" id="vkSubmit">' + esc(lang === 'zh' ? '进入看板' : 'Continue') + '</button></div>';
      document.getElementById('vkSubmit').addEventListener('click', () => {
        const v = document.getElementById('vk').value.trim();
        localStorage.setItem('agf_view_key', v);
        location.reload();
      });
      return;
    }
    if (!res.ok) {
      throw new Error('HTTP ' + res.status);
    }
    const data = await res.json();
    if (seq !== boardReqSeq) return;
    boardAuthGated = false;
    if (dot) {
      dot.classList.remove('error');
      dot.title = '';
    }
    if (data.viewer) {
      isAdminSession = Boolean(data.viewer.isAdmin);
      if (data.viewer.memberId && !myMemberId) {
        myMemberId = data.viewer.memberId;
      }
    }
    const isTabOrManual = !silent && hasLoadedBoard;
    hasLoadedBoard = true;
    lastBoardFetchedAt = Date.now();
    lastBoardData = data;
    renderBoard(data);
    if (isTabOrManual) {
      triggerReveal(document.getElementById('memberRows'));
      triggerReveal(document.getElementById('modelList'));
    }
    if (expandedMemberId) {
      loadMemberDetail(expandedMemberId, { silent });
    }
  } catch (err) {
    if (seq === boardReqSeq && (timedOut || err?.name !== 'AbortError')) {
      if (dot) {
        dot.classList.add('error');
        dot.title = lang === 'zh'
          ? '刷新失败（' + (timedOut ? '请求超时' : (err?.message || '网络异常')) + '），将自动重试'
          : 'Refresh failed (' + (timedOut ? 'timeout' : (err?.message || 'network error')) + '), retrying automatically';
      }
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (seq === boardReqSeq) {
      boardInFlight = false;
      if (boardAbortCtrl === ctrl) boardAbortCtrl = null;
      if (dot) dot.classList.remove('fetching');
      if (!silent) {
        if (fetchDimTimer) {
          clearTimeout(fetchDimTimer);
          fetchDimTimer = null;
        }
        if (shell) shell.classList.remove('is-fetching');
        clearTabLoadingSpinners();
        setTopProgress(false);
        if (rfBtn) setTimeout(() => rfBtn.classList.remove('spinning'), 220);
      }
      if (!boardAuthGated) scheduleAutoRefresh();
    }
  }
}

function fmtRateShort(r) {
  if (!r) return '';
  const fmtN = (n) => {
    const v = Number(n) || 0;
    return v >= 1 ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)) : String(Math.round(v * 1000) / 1000);
  };
  return '$' + fmtN(r.input) + '/$' + fmtN(r.output) + '/$' + fmtN(r.cacheRead);
}

function updateFocusChip() {
  const chip = document.getElementById('telemetryFocusChip');
  if (!chip) return;
  if (focusedMemberDetail && expandedMemberId === focusedMemberDetail.id) {
    chip.style.display = 'inline-flex';
    chip.textContent = (lang === 'zh' ? '仅看：' : 'Focus: ') + focusedMemberDetail.name + ' ×';
    chip.title = lang === 'zh' ? '点击恢复全家庭组视图' : 'Click to show full family group';
  } else {
    chip.style.display = 'none';
  }
}

function renderActivityChart(d) {
  const svg = document.getElementById('hourlyChart');
  const tip = document.getElementById('chartTip');
  const head = document.getElementById('chartHeading');
  const isDaily = chartMode === 'daily';
  const focus = focusedMemberDetail && expandedMemberId === focusedMemberDetail.id ? focusedMemberDetail : null;
  updateFocusChip();

  document.querySelectorAll('#chartModeTabs button').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-mode') === chartMode);
  });

  if (head) {
    if (isDaily) {
      const nDays = ((focus ? focus.daily7d : d.dailyTrend) || []).length || 7;
      if (!focus && d.period === 'custom' && d.window?.fromDate) {
        const sLbl = fmtShortDate(d.window.fromDate);
        const eLbl = fmtShortDate(d.window.toDate || d.window.fromDate);
        head.textContent = lang === 'zh'
          ? (sLbl === eLbl ? sLbl : sLbl + '–' + eLbl) + ' 每日占比走势'
          : 'Daily share (' + (sLbl === eLbl ? sLbl : sLbl + '–' + eLbl) + ')';
      } else {
        head.textContent = lang === 'zh' ? '近 ' + nDays + ' 天每日占比走势' : 'Daily usage share (' + nDays + 'd)';
      }
    } else if (!focus && d.period === 'yesterday') {
      head.textContent = lang === 'zh' ? '昨日 24 小时用量占比节律' : 'Yesterday 24h usage rhythm';
    } else if (!focus && d.period === 'custom' && d.window?.days === 1 && d.window?.fromDate) {
      const sLbl = fmtShortDate(d.window.fromDate);
      head.textContent = lang === 'zh' ? sLbl + ' 24 小时用量占比节律' : sLbl + ' 24h usage rhythm';
    } else {
      head.textContent = t('hourlyTitle');
    }
  }

  const list = focus
    ? (isDaily ? (focus.daily7d || []) : (focus.hourly || []))
    : (isDaily ? (d.dailyTrend || []) : (d.hourly || []));
  if (!list.length) {
    svg.innerHTML = '';
    return;
  }

  const W = 560;
  const H = 150;
  const padL = 38;
  const padR = 8;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const sumUsd = list.reduce((acc, x) => acc + (Number(x.usd) || 0), 0);
  const pctValues = list.map((x) => (x.sharePct !== undefined ? Number(x.sharePct) : (sumUsd > 0 ? Math.round(((Number(x.usd) || 0) / sumUsd) * 1000) / 10 : 0)));
  const rawMaxPct = Math.max(10, ...pctValues);
  const stepUnit = rawMaxPct <= 20 ? 10 : rawMaxPct <= 50 ? 25 : 50;
  const maxPct = Math.min(100, Math.ceil(rawMaxPct / stepUnit) * stepUnit);
  const offsetMs = (d.rules?.timezoneOffsetMin || 0) * 60000;
  const slotW = plotW / list.length;
  const barW = Math.max(5, Math.min(28, slotW - (list.length > 16 ? 4 : 9)));
  const tickStep = list.length <= 8 ? 1 : list.length <= 16 ? 2 : list.length <= 24 ? 4 : 5;

  const parts = [];
  [0, 0.5, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = maxPct * ratio;
    const lbl = val === 0 ? '0%' : (Number.isInteger(val) ? val : val.toFixed(1)) + '%';
    parts.push('<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="' + (ratio === 0 ? 'var(--hairline-strong)' : 'var(--hairline)') + '" stroke-width="1" ' + (ratio > 0 ? 'stroke-dasharray="2 3"' : '') + '/>');
    parts.push('<text x="' + (padL - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--muted)">' + esc(lbl) + '</text>');
  });

  list.forEach((item, i) => {
    const pctVal = pctValues[i] || 0;
    const x = padL + i * slotW + (slotW - barW) / 2;
    const bh = item.usd > 0 ? Math.max(4, (pctVal / maxPct) * plotH) : 2;
    const y = padT + plotH - bh;
    const lbl = isDaily
      ? item.label
      : String(new Date(item.hourMs + offsetMs).getUTCHours()).padStart(2, '0') + ':00';

    const byMem = !focus && Array.isArray(item.byMember) && item.byMember.length > 0 ? item.byMember : null;
    let barRects = '';
    let memTip = '';
    if (item.usd > 0 && byMem) {
      let curBottom = padT + plotH;
      const segTotal = byMem.reduce((acc, bm) => acc + (Number(bm.usd) || 0), 0) || item.usd;
      barRects = byMem.map((bm, bi) => {
        const sh = bi === byMem.length - 1
          ? Math.max(1.5, curBottom - y)
          : Math.max(1.5, (Number(bm.usd || 0) / segTotal) * bh);
        const sy = Math.max(y, curBottom - sh);
        curBottom = sy;
        return '<rect class="h-bar-rect" x="' + x.toFixed(1) + '" y="' + sy.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(1.5, sh).toFixed(1) + '" rx="' + (bi === byMem.length - 1 ? '2' : '0') + '" fill="' + esc(bm.color || 'var(--ink)') + '" fill-opacity="0.88"/>';
      }).join('');
      memTip = byMem.slice(0, 3).map((bm) => bm.name + ' ' + fmtUsd(bm.usd)).join(' / ');
    } else {
      const fill = item.usd > 0 ? (focus ? esc(focus.color || 'var(--primary)') : 'var(--ink)') : 'var(--surface-strong)';
      const opacity = item.usd > 0 ? '0.86' : '1';
      barRects = '<rect class="h-bar-rect" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="2" fill="' + fill + '" fill-opacity="' + opacity + '"/>';
    }

    parts.push(
      '<g class="h-bar-g" data-lbl="' + esc(lbl) + '" data-pct="' + pctVal + '" data-usd="' + item.usd + '" data-tok="' + (item.tokens || 0) + '" data-steps="' + (item.steps || 0) + '" data-mem="' + esc(memTip) + '">' +
        '<rect x="' + (padL + i * slotW).toFixed(1) + '" y="' + padT + '" width="' + slotW.toFixed(1) + '" height="' + plotH + '" fill="transparent" style="cursor:pointer"/>' +
        barRects +
      '</g>'
    );
    if (i % tickStep === 0 || i === list.length - 1) {
      parts.push('<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle" font-family="var(--font-mono)" font-size="10" fill="var(--muted)">' + esc(lbl) + '</text>');
    }
  });

  svg.innerHTML = parts.join('');
  svg.classList.remove('chart-pop');
  void svg.offsetWidth;
  svg.classList.add('chart-pop');
  svg.onmousemove = (e) => {
    const g = e.target.closest('.h-bar-g');
    if (!g) return;
    const lbl = g.getAttribute('data-lbl');
    const pct = Number(g.getAttribute('data-pct') || 0);
    const usd = Number(g.getAttribute('data-usd') || 0);
    const tok = Number(g.getAttribute('data-tok') || 0);
    const st = Number(g.getAttribute('data-steps') || 0);
    const memStr = g.getAttribute('data-mem') || '';
    tip.textContent = lbl + ' · ' + fmtPct(pct, usd) +
      (tok > 0 ? ' · ' + fmtTok(tok) : '') +
      ' · ' + st + (lang === 'zh' ? ' 轮 (' : ' steps (') + fmtUsd(usd) + ')' +
      (memStr ? ' · ' + memStr : '');
    tip.classList.add('show');
  };
  svg.onmouseleave = () => tip.classList.remove('show');
}

function describeIntegrityEvent(ev) {
  const kind = String(ev?.kind || '');
  const rawSummary = String(ev?.summary || '');
  const isZh = lang === 'zh';
  const catalog = {
    'bucket.rollback': {
      tagZh: '历史用量变小',
      tagEn: 'Usage dropped',
      titleZh: '历史用量变小（已保留原值）',
      titleEn: 'Past usage dropped (original kept)',
      fallbackZh: '某历史时段的本地用量记录比之前变小了，常见于删聊天记录或 IDE 撤回/压缩旧对话。系统已自动保留原数值，不会少算额度。',
      fallbackEn: 'Reported usage for a past hour dropped below a previously recorded total (deleting chats or IDE undo/compaction). Original total is preserved.',
    },
    'odometer.shrink': {
      tagZh: '本地对话减少',
      tagEn: 'Chat history shrank',
      titleZh: '本地历史对话记录减少',
      titleEn: 'Local chat history shrank',
      fallbackZh: '本机累计对话记录比之前变少了，常见于删除聊天会话、清理缓存或 IDE 撤回步骤。已上报统计不受影响。',
      fallbackEn: 'Local conversation files or step totals shrank compared to prior sync. Server totals remain intact.',
    },
    'device.limit': {
      tagZh: '设备数超限',
      tagEn: 'Device limit',
      titleZh: '新设备超出上限（已拦截）',
      titleEn: 'New device blocked (limit reached)',
      fallbackZh: '该成员绑定的设备数已达上限，新设备同步已被拒绝。如属正常换机，请在后台重置邀请码。',
      fallbackEn: 'This member hit the per-member device cap and a new device was blocked. Rotate their invite if they switched machines.',
    },
    'quota.unattributed': {
      tagZh: '额度异常消耗',
      tagEn: 'Unattributed drop',
      titleZh: '共享额度骤降（未查到对应上报）',
      titleEn: 'Unattributed quota drop',
      fallbackZh: '共享订阅池剩余额度明显下降，但同期未收到任何成员的新增用量记录，可能有成员在未开同步或切错账号的设备上消耗了额度。',
      fallbackEn: 'Shared weekly quota dropped noticeably while no member uploaded new usage — someone may be using an unsynced or mismatched device.',
    },
    'ghost.online': {
      tagZh: '疑似未报',
      tagEn: 'Suspect gap',
      titleZh: '共享池掉额期间疑似未上报',
      titleEn: 'Suspected unattributed usage',
      fallbackZh: '该成员在共享额度下降期间处于在线 0 上报、切号暂停或未同步状态，请核实本机同步是否正常开启。',
      fallbackEn: 'Member had zero reported usage, mismatch pause, or was offline during a shared quota drop.',
    },
    'quota.outlier': {
      tagZh: '额度冲突',
      tagEn: 'Quota conflict',
      titleZh: '异常订阅额度上报（已拒绝）',
      titleEn: 'Conflicting quota snapshot rejected',
      fallbackZh: '该成员上报的共享池剩余额度与主号同期核验值严重冲突，系统已忽略该异常值。',
      fallbackEn: 'Member reported a shared quota remaining % far lower than the authoritative master/peer check; ignored.',
    },
    'payload.anomaly': {
      tagZh: '数据异常',
      tagEn: 'Payload anomaly',
      titleZh: '上报用量比例异常（疑似篡改）',
      titleEn: 'Implausible usage payload detected',
      fallbackZh: '该设备上报了多轮对话但 Token 数为 0 或极低，疑似本地修改或缩水上报数据。',
      fallbackEn: 'Device reported multiple turns with zero or implausibly low tokens per step.',
    },
    'version.downgrade': {
      tagZh: '版本回退',
      tagEn: 'Version downgrade',
      titleZh: '客户端版本异常回退',
      titleEn: 'Client version downgraded',
      fallbackZh: '该设备客户端版本比之前上报的版本更旧，可能是手动降级或使用了修改版客户端。',
      fallbackEn: 'Device reverted to an older client version than previously observed.',
    },
    'session.wipe': {
      tagZh: '单会话删改',
      tagEn: 'Session wiped',
      titleZh: '单个历史会话消失或步数骤减',
      titleEn: 'Individual conversation wiped or shrank',
      fallbackZh: '匿名会话里程表检测到近期活跃的历史对话被删除或步数大幅减少（即使总步数持平或增加也会被捕获）。已上报到服务端的历史统计不受影响。',
      fallbackEn: 'Per-conversation anonymous odometer detected a vanished or shrunken active conversation. Server totals remain intact.',
    },
    'version.blocked': {
      tagZh: '版本被拦截',
      tagEn: 'Version blocked',
      titleZh: '低于最低客户端版本门禁（已拒收）',
      titleEn: 'Blocked by minimum version gate',
      fallbackZh: '该设备使用的客户端版本低于家庭组管理员设定的最低版本要求，同步已被拒绝。',
      fallbackEn: 'Sync rejected because the client version is below the admin-configured minimum version gate.',
    },
  };
  const info = catalog[kind] || {
    tagZh: kind || '风险提示',
    tagEn: kind || 'Risk notice',
    titleZh: '风险异常提示',
    titleEn: 'Risk anomaly detected',
    fallbackZh: rawSummary,
    fallbackEn: rawSummary,
  };

  let summary = rawSummary;
  if (isZh) {
    // Rewrite legacy jargon rows ("高水位" / "桶" / "DB 数") into plain human Chinese directly
    const legacyRb = rawSummary.match(/^(.+?)\\s+上报数据低于服务端高水位[（(]如\\s+(.+?)\\s+\\$([\\d.]+)\\s*->\\s*\\$([\\d.]+)[，,]\\s*共\\s*(\\d+)\\s*桶[）)]/);
    const legacyOdo = rawSummary.match(/^(.+?)\\s+本机对话统计异常回退[（(]DB\\s*数\\s*(\\d+)\\s*->\\s*(\\d+)[，,]\\s*历史轮次\\s*(\\d+)\\s*->\\s*(\\d+)[）)]/);
    const legacyDev = rawSummary.match(/^(.+?)\\s+试图绑定超出上限的新设备[（(]已达\\s*(\\d+)\\s*台上限[）)]/);
    const legacyUnattr = rawSummary.match(/^共享(.+?)由\\s*([\\d.]+)%\\s*骤降至\\s*([\\d.]+)%[（(]-([\\d.]+)%[）)][，,]但同窗口无任何成员用量上报(.*)$/);

    if (legacyRb) {
      const [, who, mod, pUsd, nUsd, cntStr] = legacyRb;
      const cnt = Number(cntStr) || 1;
      const prevN = Number(pUsd) || 0;
      const nextN = Number(nUsd) || 0;
      const mild = cnt === 1 && prevN > 0 && (prevN - nextN) / prevN < 0.35;
      const cause = mild
        ? '可能原因：在 IDE 中撤回/压缩了旧对话，或删除了少量历史消息。'
        : '可能原因：删除了本地聊天记录或清理了对话数据库。';
      const cntNote = cnt > 1 ? '（共涉及 ' + cnt + ' 个时段）' : '';
      summary = who + ' 的 ' + mod + ' 历史用量记录变小了（$' + pUsd + ' -> $' + nUsd + '）' + cntNote + '。' + cause + '系统已自动保留原数值，不会少算已用额度。';
    } else if (legacyOdo) {
      const [, who, db1, db2, st1, st2] = legacyOdo;
      summary = Number(db1) > Number(db2)
        ? who + ' 本机保存的历史对话文件变少了（对话文件 ' + db1 + ' -> ' + db2 + ' 个，累计轮次 ' + st1 + ' -> ' + st2 + '）。可能原因：删除了聊天会话或清理了本地缓存。已上报到服务端的统计不受影响。'
        : who + ' 本机历史对话累计轮次变少了（对话文件仍为 ' + db2 + ' 个，累计轮次 ' + st1 + ' -> ' + st2 + '）。可能原因：在 IDE 中撤回/重写了对话步骤或触发了上下文压缩。已上报到服务端的统计不受影响。';
    } else if (legacyDev) {
      const [, who, maxD] = legacyDev;
      summary = who + ' 尝试绑定超出上限的新设备（每人最多 ' + maxD + ' 台），系统已拒绝同步。可能原因：邀请码外泄或频繁换机，如属正常换机请在后台重置邀请码。';
    } else if (legacyUnattr) {
      const [, poolLbl, pPct, nPct, dPct, tail] = legacyUnattr;
      summary = '共享' + poolLbl + '从 ' + pPct + '% 骤降至 ' + nPct + '%（减少了 ' + dPct + '%），但同期未收到任何成员的新增用量记录' + (tail || '') + '。可能原因：有成员在未开同步或切错账号的设备上使用了家庭组额度。';
    } else if (!summary) {
      summary = info.fallbackZh;
    }
  } else {
    summary = info.fallbackEn;
  }

  return {
    tag: isZh ? info.tagZh : info.tagEn,
    title: isZh ? info.titleZh : info.titleEn,
    summary,
    explain: '',
  };
}

async function loadMemberDetail(memberId, opts) {
  const silent = Boolean(opts && opts.silent);
  const box = document.getElementById('detail-cell-' + memberId);
  if (!box) return;
  const seq = ++detailReqSeq;
  if (!silent || !box.querySelector('.detail-grid')) {
    box.innerHTML =
      '<div class="detail-skel-wrap">' +
        '<div class="detail-skel-head"><span class="inline-spin"></span><span>' + (lang === 'zh' ? '加载成员明细中...' : 'Loading member details...') + '</span></div>' +
        '<div class="detail-grid">' +
          '<div class="detail-col"><div class="skel" style="width:92px;height:11px;margin-bottom:8px"></div><div class="skel" style="width:100%;height:12px;margin-bottom:6px"></div><div class="skel" style="width:86%;height:12px"></div></div>' +
          '<div class="detail-col"><div class="skel" style="width:108px;height:11px;margin-bottom:8px"></div><div class="skel" style="width:100%;height:34px"></div></div>' +
          '<div class="detail-col"><div class="skel" style="width:88px;height:11px;margin-bottom:8px"></div><div class="skel" style="width:100%;height:12px;margin-bottom:6px"></div><div class="skel" style="width:74%;height:12px"></div></div>' +
        '</div>' +
      '</div>';
  }
  const qs = buildBoardQueryParams(false);
  try {
    const res = await fetch('/api/board/member/' + encodeURIComponent(memberId) + '?' + qs.toString(), { headers: viewHeaders(), credentials: 'same-origin', redirect: 'error' });
    if (seq !== detailReqSeq) return;
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (seq !== detailReqSeq) return;
    const caps = d.caps || {};
    const q = d.quota || {};
    const isPoolMode = q.quotaMode === 'pool';
    const isSubMode = q.quotaMode === 'subscription';
    const quotaPct = q.quotaPct ?? 100;
    const tb = d.tokensBreakdown || {};
    const curServerVer = d.serverVersion || boardServerVersion || adminServerVersion || '';

    const subPoolItem = (lbl, poolObj) => {
      if (!poolObj || !poolObj.available) return '';
      const st = poolObj.status || 'ok';
      if (st === 'pending') return '<div class="detail-win-head"><span>' + esc(lbl) + '</span><strong>' +
        (lang === 'zh' ? '个人份额待核对' : 'Personal share pending') + '</strong></div>';
      const usedPool = Number(poolObj.memberPoolPct) || 0;
      const relPct = Number(poolObj.quotaUsedPct) || 0;
      const barPct = Math.min(100, relPct);
      const cd = fmtResetCountdown(poolObj.resetInMs);
      const overDiff = Math.round(Math.max(0, usedPool - quotaPct) * 10) / 10;
      const multiple = quotaPct > 0 ? Math.round((usedPool / quotaPct) * 10) / 10 : 0;
      let subLeft = '';
      if (usedPool <= 0) {
        subLeft = lang === 'zh' ? '本轮暂未消耗' : 'No usage this cycle';
      } else if (st === 'over' && overDiff > 0) {
        subLeft = lang === 'zh'
          ? '超额 +' + overDiff + '%（' + (multiple >= 1.5 ? '达限额 ' + multiple + ' 倍' : '达个人限额 ' + relPct + '%') + '）'
          : 'Over +' + overDiff + '% (' + (multiple >= 1.5 ? multiple + '× limit' : relPct + '% of limit') + ')';
      } else {
        subLeft = lang === 'zh' ? '达个人限额 ' + relPct + '%' : relPct + '% of personal limit';
      }
      const resetTxt = cd ? (lang === 'zh' ? cd + ' 后重置' : 'resets in ' + cd) : '';
      const provHint = poolObj.provisional
        ? (lang === 'zh' ? ' · 含待同步设备' : ' · pending sync')
        : '';
      return '<div>' +
        '<div class="detail-win-head" style="margin-bottom:2px">' +
          '<span style="color:var(--body)">' + esc(lbl) + '</span>' +
          '<span class="mono"><strong class="meter-pct ' + esc(st) + '">' + (lang === 'zh' ? '估算 ' : 'Est. ') + usedPool + '%</strong> <span style="color:var(--muted)">/ ' + quotaPct + '%</span></span>' +
        '</div>' +
        '<div class="detail-win-sub mono"><span>' + esc(subLeft + provHint) + '</span>' + (resetTxt ? '<span>' + esc(resetTxt) + '</span>' : '') + '</div>' +
        '<div class="meter-track"><div class="meter-fill ' + esc(st) + '" style="width:' + barPct + '%"></div></div>' +
      '</div>';
    };

    const shareWinItem = (lbl, winObj, usedUsd) => {
      const w = winObj || {};
      const st = isSubMode ? 'ok' : (w.quotaStatus || 'ok');
      const barPct = Math.min(100, isSubMode ? (Number(w.sharePct) || 0) : (Number(w.quotaUsedPct) || 0));
      const rightTxt = isPoolMode
        ? '<strong style="color:var(--ink)">' + (w.poolUsedPct || 0) + '%</strong> <span style="color:var(--muted)">/ ' + quotaPct + '% · ' + fmtUsd(usedUsd) + '</span>'
        : isSubMode
          ? '<strong style="color:var(--ink)">' + fmtPct(w.sharePct || 0, usedUsd) + '</strong> <span style="color:var(--muted)">· ' + fmtUsd(usedUsd) + '</span>'
          : '<strong style="color:var(--ink)">' + fmtPct(w.sharePct || 0, usedUsd) + '</strong> <span style="color:var(--muted)">/ ' + quotaPct + '% · ' + fmtUsd(usedUsd) + '</span>';
      return '<div>' +
        '<div class="detail-win-head">' +
          '<span style="color:var(--body)">' + esc(lbl) + '</span>' +
          '<span class="mono">' + rightTxt + '</span>' +
        '</div>' +
        '<div class="meter-track"><div class="meter-fill ' + esc(st) + '" style="width:' + barPct + '%"></div></div>' +
      '</div>';
    };

    const kvTile = (lbl, mainVal, subVal) =>
      '<div class="detail-kv-tile">' +
        '<div class="detail-kv-lbl">' + esc(lbl) + '</div>' +
        '<div class="detail-kv-val mono" title="' + esc(mainVal + (subVal ? ' ' + subVal : '')) + '">' + esc(mainVal) + (subVal ? ' <span>' + esc(subVal) + '</span>' : '') + '</div>' +
      '</div>';
    const fourthTile = (tb.thinkingTokens || 0) > 0
      ? kvTile(lang === 'zh' ? '思考占比' : 'Thinking', (tb.thinkingShareOfOutPct || 0) + '%', '(' + fmtTok(tb.thinkingTokens) + ')')
      : (tb.cacheSavedUsd || 0) > 0
        ? kvTile(lang === 'zh' ? '缓存省约' : 'Cache saved', fmtUsd(tb.cacheSavedUsd), '')
        : kvTile(lang === 'zh' ? '对话轮次' : 'Steps', String(d.periodSteps || 0), lang === 'zh' ? '轮' : 'steps');
    const cacheGrid =
      '<div class="detail-kv-grid">' +
        kvTile(lang === 'zh' ? '新输入' : 'Input', fmtTok(tb.inputTokens || 0), '(' + fmtUsd(tb.inputUsd || 0) + ')') +
        kvTile(lang === 'zh' ? '输出' : 'Output', fmtTok(tb.outputTokens || 0), '(' + fmtUsd(tb.outputUsd || 0) + ')') +
        kvTile(lang === 'zh' ? '缓存读取' : 'Cache read', fmtTok(tb.cacheReadTokens || 0), '(' + fmtUsd(tb.cacheReadUsd || 0) + ')') +
        fourthTile +
      '</div>';
    const card1Meta = (tb.totalTokens || 0) > 0
      ? '<span class="detail-col-meta mono" style="color:var(--good)">' + (lang === 'zh' ? '缓存命中 ' : 'Cache ') + (tb.cacheHitPct || 0) + '%</span>'
      : '';

    const mColor = (lastBoardMembers[memberId] && lastBoardMembers[memberId].color) || 'var(--primary)';
    const d7List = Array.isArray(d.daily7d) ? d.daily7d : [];
    const maxD = Math.max(0.01, ...d7List.map((x) => Number(x.usd) || 0));
    const total7dUsd = d7List.reduce((acc, x) => acc + (Number(x.usd) || 0), 0);
    const total7dSteps = d7List.reduce((acc, x) => acc + (Number(x.steps) || 0), 0);
    const active7dDays = d7List.filter((x) => (Number(x.usd) || 0) > 0 || (Number(x.steps) || 0) > 0).length;
    const avg7dUsd = d7List.length > 0 ? total7dUsd / d7List.length : 0;
    const activeAvgUsd = active7dDays > 0 ? total7dUsd / active7dDays : 0;
    let peakDay = null;
    for (const x of d7List) {
      if ((Number(x.usd) || 0) > 0 && (!peakDay || Number(x.usd) > Number(peakDay.usd))) {
        peakDay = x;
      }
    }
    const fmtCompactUsd = (val) => {
      const n = Number(val) || 0;
      if (n <= 0) return '';
      if (n >= 10) return '$' + Math.round(n);
      if (n >= 0.1) return '$' + n.toFixed(1);
      return '$' + n.toFixed(2);
    };
    const subObjForD7 = isSubMode && q.subscription ? q.subscription : null;
    const subLimPool = subObjForD7
      ? (subObjForD7.limitingPool === 'thirdParty' ? subObjForD7.thirdParty : subObjForD7.gemini)
      : null;
    const subCycleStartMs = Number(
      subLimPool?.cycleStartMs || subObjForD7?.gemini?.cycleStartMs || subObjForD7?.thirdParty?.cycleStartMs || 0,
    ) || null;
    const todayIdx = d7List.length - 1;
    let cycleStartIdx = -1;
    if (subCycleStartMs && d7List.length > 0) {
      for (let idx = 0; idx < d7List.length; idx++) {
        const ds = Number(d7List[idx].dayStartMs) || 0;
        if (ds > 0 && subCycleStartMs >= ds && subCycleStartMs < ds + 86_400_000) {
          cycleStartIdx = idx;
          break;
        }
      }
    }
    let defaultD7Idx = todayIdx >= 0 ? todayIdx : 0;
    if (todayIdx >= 0 && (Number(d7List[todayIdx]?.usd) || 0) <= 0) {
      for (let idx = todayIdx - 1; idx >= 0; idx--) {
        if ((Number(d7List[idx]?.usd) || 0) > 0) {
          defaultD7Idx = idx;
          break;
        }
      }
    }
    const savedPinned = pinnedD7ByMember[memberId];
    const activeD7Idx =
      Number.isInteger(savedPinned) && savedPinned >= 0 && savedPinned < d7List.length
        ? savedPinned
        : defaultD7Idx;

    const renderD7ReadoutHtml = (idx) => {
      const x = d7List[idx];
      if (!x) return '<span class="d7-readout-right">' + esc(lang === 'zh' ? '暂无 7 天数据' : 'No 7d data') + '</span>';
      const isTod = idx === todayIdx;
      const isCyc = idx === cycleStartIdx;
      const badges =
        (isTod ? '<span class="d7-readout-badge">' + (lang === 'zh' ? '今' : 'Today') + '</span>' : '') +
        (isCyc ? '<span class="d7-readout-badge is-cycle">' + (lang === 'zh' ? '本轮起' : 'Cycle') + '</span>' : '');
      const u = Number(x.usd) || 0;
      const st = Number(x.steps) || 0;
      const tk = Number(x.tokens) || 0;
      const left =
        '<span class="d7-readout-left mono">' +
          '<span>' + esc(x.label) + '</span>' +
          badges +
          (u > 0 ? '<span>' + fmtUsd(u) + '</span>' : '') +
        '</span>';
      const rightParts = [];
      if (u > 0 || st > 0) {
        rightParts.push(st + (lang === 'zh' ? ' 轮' : ' steps'));
        if (tk > 0) rightParts.push(fmtTok(tk));
        if (total7dUsd > 0) rightParts.push((lang === 'zh' ? '占 7 天 ' : '7d ') + fmtPct(x.sharePct || 0, u));
      } else {
        rightParts.push(lang === 'zh' ? '当日无消耗' : 'No usage');
      }
      return left + '<span class="d7-readout-right mono">' + esc(rightParts.join(' · ')) + '</span>';
    };

    const avgLinePct = avg7dUsd > 0 && maxD > 0 ? Math.max(4, Math.min(96, Math.round((avg7dUsd / maxD) * 100))) : 0;
    const avgLayerHtml = avgLinePct > 0
      ? '<div class="d7-avg-layer">' +
          '<div class="d7-avg-line" style="bottom:' + avgLinePct + '%"></div>' +
          '<span class="d7-avg-lbl mono" style="bottom:calc(' + avgLinePct + '% + 2px)">' + (lang === 'zh' ? '均 ' : 'avg ') + esc(fmtCompactUsd(avg7dUsd)) + '</span>' +
        '</div>'
      : '';

    const bars7d = d7List.map((x, idx) => {
      const u = Number(x.usd) || 0;
      const barH = u > 0 ? Math.max(7, Math.round((u / maxD) * 100)) : 0;
      const cls =
        'mini-col' +
        (idx === activeD7Idx ? ' is-active' : '') +
        (idx === cycleStartIdx && idx > 0 ? ' is-cycle-start' : '');
      const valTag = u > 0 ? '<span class="mini-val mono">' + esc(fmtCompactUsd(u)) + '</span>' : '';
      return '<div class="' + cls + '" data-d7-idx="' + idx + '" tabindex="0">' +
        '<div class="mini-bar" style="height:' + (u > 0 ? barH + '%' : '3px') + ';background:' + (u > 0 ? esc(mColor) : 'var(--surface-strong)') + '">' +
          valTag +
        '</div>' +
      '</div>';
    }).join('');

    const hasSubTags = todayIdx >= 0 || cycleStartIdx >= 0;
    const axis7d = d7List.map((x, idx) => {
      const isTod = idx === todayIdx;
      const isCyc = idx === cycleStartIdx;
      const cls =
        'd7-day' +
        (isTod ? ' is-today' : '') +
        (idx === activeD7Idx ? ' is-active' : '');
      let subTag = '';
      if (isTod && isCyc) {
        subTag = '<span class="d7-day-tag is-today">' + (lang === 'zh' ? '今·本轮' : 'Now') + '</span>';
      } else if (isTod) {
        subTag = '<span class="d7-day-tag is-today">' + (lang === 'zh' ? '今' : 'Now') + '</span>';
      } else if (isCyc) {
        subTag = '<span class="d7-day-tag">' + (lang === 'zh' ? '本轮' : 'Cycle') + '</span>';
      } else if (hasSubTags) {
        subTag = '<span class="d7-day-tag" style="visibility:hidden">·</span>';
      }
      return '<div class="' + cls + '" data-d7-idx="' + idx + '">' +
        '<span class="mini-lbl mono">' + esc(x.label.slice(3)) + '</span>' +
        subTag +
      '</div>';
    }).join('');

    const d7SummaryHtml =
      '<div class="d7-summary">' +
        '<div class="d7-stat">' +
          '<div class="d7-stat-lbl">' + (lang === 'zh' ? '7 天合计' : '7d total') + '</div>' +
          '<div class="d7-stat-val mono">' + fmtUsd(total7dUsd) + '</div>' +
          '<div class="d7-stat-sub mono">' + active7dDays + '/7 ' + (lang === 'zh' ? '天活跃' : 'active') + '</div>' +
        '</div>' +
        '<div class="d7-stat">' +
          '<div class="d7-stat-lbl">' + (lang === 'zh' ? '7 日日均' : 'Daily avg') + '</div>' +
          '<div class="d7-stat-val mono">' + fmtUsd(avg7dUsd) + '</div>' +
          '<div class="d7-stat-sub mono">' + (active7dDays > 0 && active7dDays < 7
            ? (lang === 'zh' ? '活跃均 ' : 'act ') + fmtCompactUsd(activeAvgUsd)
            : total7dSteps + (lang === 'zh' ? ' 轮' : ' steps')) + '</div>' +
        '</div>' +
        '<div class="d7-stat">' +
          '<div class="d7-stat-lbl">' + (lang === 'zh' ? '单日峰值' : 'Peak day') + '</div>' +
          '<div class="d7-stat-val mono">' + (peakDay ? fmtUsd(peakDay.usd) : '—') + '</div>' +
          '<div class="d7-stat-sub mono">' + (peakDay ? esc(peakDay.label) : (lang === 'zh' ? '暂无消耗' : 'No usage')) + '</div>' +
        '</div>' +
      '</div>';

    const devRows = (d.devices || []).length
      ? '<div class="dev-list">' + d.devices.map((dev) => {
          const shortId = dev.deviceTag || ('#' + String(dev.deviceId || '').replace(/^#/, '').slice(-4));
          const plat = dev.platform || '';
          const devKind = dev.clientKind || d.lastClientKind || '';
          const devVer = dev.clientVersion || d.lastClientVersion || '';
          const devVerBadge = renderClientVersionTag(devKind, devVer, curServerVer);
          const geoTxt = dev.country ? (dev.city ? dev.country + ' · ' + dev.city : dev.country) : '';
          const netTxt = dev.maskedIp
            ? dev.maskedIp + (geoTxt ? ' (' + geoTxt + ')' : '')
            : (geoTxt || (lang === 'zh' ? '本地网络' : 'Local network'));
          const usageTxt = (dev.tokens || 0) > 0
            ? fmtPct(dev.sharePct || 0, dev.totalUsd) + ' · ' + fmtTok(dev.tokens || 0)
            : (lang === 'zh' ? '本窗口无消耗' : 'No usage');
          return '<div class="dev-item">' +
            '<div class="dev-top">' +
              '<div class="dev-id-grp mono"><span class="dev-id-tag">' + esc(shortId) + '</span>' + (plat ? '<span>' + esc(plat) + '</span>' : '') + devVerBadge + '</div>' +
              '<span class="dev-time mono">' + esc((lang === 'zh' ? '最近联络 ' : 'Last seen ') + fmtAgo(dev.lastUpdatedAt)) + '</span>' +
            '</div>' +
            '<div class="dev-bot">' +
              '<span class="dev-net mono" title="' + esc(netTxt) + '">' + esc(netTxt) + '</span>' +
              '<span class="dev-usage mono">' + esc(usageTxt) + '</span>' +
            '</div>' +
            '<div class="detail-foot-meta">' + esc(dev.usageThroughAt
              ? (lang === 'zh' ? '用量已同步至 ' : 'Usage synced through ') + new Date(dev.usageThroughAt).toLocaleString()
              : (lang === 'zh' ? '用量同步进度未知' : 'Usage coverage unknown')) + '</div>' +
          '</div>';
        }).join('') + '</div>'
      : '<div class="detail-foot-meta">' + esc(lang === 'zh' ? '暂无已上报设备' : 'No devices reported') + '</div>';

    const srcHeadParts = [];
    if (d.sources?.desktopUsd > 0 && d.sources?.cliUsd > 0) {
      srcHeadParts.push('IDE ' + (d.sources?.desktopPct || 0) + '% / CLI ' + (d.sources?.cliPct || 0) + '%');
    } else if (d.sources?.desktopUsd > 0) {
      srcHeadParts.push('IDE 100%');
    } else if (d.sources?.cliUsd > 0) {
      srcHeadParts.push('CLI 100%');
    }
    srcHeadParts.push((d.deviceCount || 0) + (lang === 'zh' ? ' 台设备' : ' dev'));
    const card2Meta = '<span class="detail-col-meta mono">' + esc(srcHeadParts.join(' · ')) + '</span>';

    const estTip = lang === 'zh' ? '未知新模型枚举，按保守参考单价估算' : 'Fallback model pricing';
    const modList = d.modelBreakdown || [];
    const modRows = modList.length
      ? '<div class="detail-model-list">' + modList.slice(0, 5).map((m, i) => {
          const rTip = m.rate ? (lang === 'zh' ? '单价 (每 1M In/Out/Cache)：' : 'Rate/1M: ') + fmtRateShort(m.rate) : '';
          const c = CURSOR_TIMELINE_COLORS[i % CURSOR_TIMELINE_COLORS.length];
          const w = Math.max(3, Math.min(100, Number(m.sharePct) || 0));
          return '<div class="detail-model-item" title="' + esc(rTip) + '">' +
            '<div class="detail-model-head">' +
              '<span class="model-name"><span class="dot" style="width:6px;height:6px;background:' + c + '"></span><span class="model-name-text">' + esc(m.model) + (m.isEstimated ? ' <span class="ntag ntag-gray" title="' + esc(estTip) + '">est</span>' : '') + '</span></span>' +
              '<span class="mono" style="white-space:nowrap;flex-shrink:0"><strong style="color:var(--ink)">' + fmtPct(m.sharePct, m.usd) + '</strong> <span style="color:var(--muted)">(' + fmtUsd(m.usd) + ')</span></span>' +
            '</div>' +
            '<div class="detail-model-track"><div class="detail-model-fill" style="width:' + w + '%;background:' + c + '"></div></div>' +
          '</div>';
        }).join('') + '</div>'
      : '<div style="font-size:11.5px;color:var(--muted)">' + (lang === 'zh' ? '当前窗口暂无模型用量' : 'No model usage in this window') + '</div>';
    const card3Meta = modList.length
      ? '<span class="detail-col-meta mono">' + modList.length + (lang === 'zh' ? ' 个模型 · ' : ' models · ') + fmtUsd(d.periodUsd || 0) + '</span>'
      : '';

    const auditEv = (d.recentIntegrityEvents || [])[0] || null;
    const shieldSvg = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.8L13.2 4V7.8C13.2 11 10.9 13.4 8 14.3C5.1 13.4 2.8 11 2.8 7.8V4L8 1.8Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 5.4V8.5M8 10.8H8.01" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    const auditDesc = auditEv ? describeIntegrityEvent(auditEv) : null;
    const card3Bottom = auditEv && auditDesc
      ? '<div class="detail-audit-box' + (auditEv.severity === 'high' ? '' : ' is-warn') + '">' +
          '<div class="detail-audit-head"><span>' + shieldSvg + esc(auditDesc.title) + '</span><span class="detail-audit-time mono">' + esc(fmtAgo(auditEv.detected_at)) + '</span></div>' +
          '<div class="detail-audit-body">' + esc(auditDesc.summary) + '</div>' +
          (auditDesc.explain ? '<div class="detail-audit-explain">' + esc(auditDesc.explain) + '</div>' : '') +
        '</div>'
      : '<div class="detail-foot-meta mono"><span>' + esc(lang === 'zh' ? '本窗口累计' : 'Window total') + '</span><span>' + (d.periodSteps || 0) + (lang === 'zh' ? ' 轮 · ' : ' steps · ') + fmtTok(d.periodTokens || 0) + '</span></div>';

    const detailWinHtml = isSubMode && q.subscription
      ? subPoolItem(lang === 'zh' ? '本轮 Gemini 周限额' : 'Gemini weekly limit', q.subscription.gemini) +
        subPoolItem(lang === 'zh' ? '本轮 Claude 周限额' : 'Claude weekly limit', q.subscription.thirdParty) +
        shareWinItem(lang === 'zh' ? '今日历史用量占比' : 'Today usage', q.today, caps.dailyUsedUsd) +
        shareWinItem(lang === 'zh' ? '近 7 天历史用量占比' : '7d usage', q.weekly, caps.weeklyUsedUsd)
      : shareWinItem(lang === 'zh' ? '今日' : 'Daily', q.today, caps.dailyUsedUsd) +
        shareWinItem(lang === 'zh' ? '近 7 天' : '7 days', q.weekly, caps.weeklyUsedUsd) +
        shareWinItem(lang === 'zh' ? '本周期' : 'Cycle', q.cycle, caps.cycleUsedUsd);

    box.innerHTML =
      '<div class="detail-grid' + (silent ? '' : ' agf-reveal') + '">' +
        '<div class="detail-col">' +
          '<div class="detail-col-head"><h4>' + (isSubMode ? (lang === 'zh' ? '本轮限额与历史用量' : 'Quota limits & history') : (lang === 'zh' ? '多窗口占比与费用' : 'Window shares & cost')) + '</h4>' + card1Meta + '</div>' +
          '<div class="detail-win-list">' +
            detailWinHtml +
          '</div>' +
          cacheGrid +
        '</div>' +
        '<div class="detail-col">' +
          '<div class="detail-col-head"><h4>' + (lang === 'zh' ? '近 7 天走势与设备' : '7-day trend & devices') + '</h4>' + card2Meta + '</div>' +
          d7SummaryHtml +
          '<div class="d7-chart" data-d7-member="' + esc(memberId) + '">' +
            '<div class="d7-plot">' + avgLayerHtml + bars7d + '</div>' +
            '<div class="d7-axis">' + axis7d + '</div>' +
          '</div>' +
          '<div class="d7-readout" id="d7Readout_' + esc(memberId) + '">' + renderD7ReadoutHtml(activeD7Idx) + '</div>' +
          devRows +
        '</div>' +
        '<div class="detail-col">' +
          '<div class="detail-col-head"><h4>' + (lang === 'zh' ? '模型使用占比' : 'Model share') + '</h4>' + card3Meta + '</div>' +
          modRows +
          card3Bottom +
        '</div>' +
      '</div>';

    const d7ChartEl = box.querySelector('.d7-chart');
    const d7ReadoutEl = box.querySelector('.d7-readout');
    if (d7ChartEl && d7ReadoutEl && d7List.length > 0) {
      let currentPinned = activeD7Idx;
      const setD7Highlight = (idx) => {
        if (!Number.isInteger(idx) || idx < 0 || idx >= d7List.length) return;
        d7ChartEl.querySelectorAll('[data-d7-idx]').forEach((el) => {
          el.classList.toggle('is-active', Number(el.getAttribute('data-d7-idx')) === idx);
        });
        d7ReadoutEl.innerHTML = renderD7ReadoutHtml(idx);
      };
      d7ChartEl.querySelectorAll('[data-d7-idx]').forEach((el) => {
        const idx = Number(el.getAttribute('data-d7-idx'));
        el.addEventListener('mouseenter', () => {
          d7ChartEl.classList.add('is-hovering');
          setD7Highlight(idx);
        });
        el.addEventListener('focus', () => {
          d7ChartEl.classList.add('is-hovering');
          setD7Highlight(idx);
        });
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          currentPinned = idx;
          pinnedD7ByMember[memberId] = idx;
          setD7Highlight(idx);
        });
      });
      d7ChartEl.addEventListener('mouseleave', () => {
        d7ChartEl.classList.remove('is-hovering');
        setD7Highlight(currentPinned);
      });
    }

    focusedMemberDetail = d;
    if (lastBoardData) {
      renderActivityChart(lastBoardData);
      renderModelBreakdown(lastBoardData);
    }
  } catch (e) {
    box.innerHTML = '<div style="font-size:12px;color:var(--danger)">' + esc(e.message) + '</div>';
  }
}

function getSortedMembers(members) {
  const arr = (members || []).slice();
  const dir = sortDir === 'asc' ? 1 : -1;
  arr.sort((a, b) => {
    let va = 0;
    let vb = 0;
    if (sortKey === 'cap') {
      va = Number(a.quotaUsedPct) || 0;
      vb = Number(b.quotaUsedPct) || 0;
    } else if (sortKey === 'tokens') {
      va = Number(a.usedTokens) || 0;
      vb = Number(b.usedTokens) || 0;
    } else if (sortKey === 'active') {
      va = Number(a.lastSeenAt) || 0;
      vb = Number(b.lastSeenAt) || 0;
    } else {
      va = Number(a.usedUsd) || 0;
      vb = Number(b.usedUsd) || 0;
    }
    if (va !== vb) return (va - vb) * dir;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  return arr;
}

function syncSortHeaders() {
  document.querySelectorAll('#memberTableHead th.sortable').forEach((th) => {
    const k = th.getAttribute('data-sort');
    const isAct = k === sortKey;
    th.classList.toggle('active-sort', isAct);
    const ind = th.querySelector('.sort-ind');
    if (ind) ind.textContent = isAct ? (sortDir === 'asc' ? '↑' : '↓') : '';
  });
}

function renderMemberRows(d) {
  syncSortHeaders();
  const tbody = document.getElementById('memberRows');
  const ribbonStrip = document.getElementById('ribbonStrip');
  const hasPlanSplit = Number(d.rules?.monthlyPlanCost || 0) > 0;
  const planCur = d.rules?.monthlyPlanCurrency || 'USD';
  const estTip = lang === 'zh' ? '未知新模型枚举，按保守参考单价估算' : 'Fallback model pricing';

  if (!d.members || d.members.length === 0) {
    if (ribbonStrip) ribbonStrip.style.display = 'none';
    tbody.innerHTML =
      '<tr><td colspan="5" style="border-bottom:none;padding:0">' +
      '<div class="empty-pane">' +
        '<h3>' + esc(lang === 'zh' ? '3 步开启你的 Google 家庭组透明看板' : 'Set up your Google Family Group board in 3 steps') + '</h3>' +
        '<ol class="empty-steps">' +
          '<li>1. ' + esc(lang === 'zh' ? '点击右上角或下方「家庭组管理」，输入管理员密钥解锁控制台' : 'Click Manage family and unlock with AGY_FAMILY_ADMIN_KEY') + '</li>' +
          '<li>2. ' + esc(lang === 'zh' ? '添加家庭成员（最多 6 人：1 位管理员 + 5 位成员，配额比例留空自动均分）' : 'Add up to 6 members (leave quota blank for automatic equal split)') + '</li>' +
          '<li>3. ' + esc(lang === 'zh' ? '复制一行接入命令发给成员，粘贴执行后 IDE 与 CLI 自动同步并启用 /family' : 'Send each member their 1-line command to sync IDE & CLI automatically') + '</li>' +
        '</ol>' +
        '<div class="empty-code mono">npm i -g agy-family &amp;&amp; agy-family join "agyfam://join?d=..."</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button class="btn btn-primary" id="emptyOpenAdminBtn">' + esc(lang === 'zh' ? '打开家庭组管理，添加成员' : 'Open Family Manager') + '</button>' +
          '<button class="btn" id="emptyOpenGuideBtn">' + esc(t('guideBtn')) + '</button>' +
        '</div>' +
      '</div></td></tr>';
    document.getElementById('emptyOpenAdminBtn')?.addEventListener('click', () => document.getElementById('adminBtn').click());
    document.getElementById('emptyOpenGuideBtn')?.addEventListener('click', () => document.getElementById('guideBtn').click());
    return;
  }

  if (ribbonStrip) ribbonStrip.style.display = 'block';
  const triSvg = '<svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><path d="M3 1.8L7.8 5L3 8.2V1.8Z"/></svg>';
  const sorted = getSortedMembers(d.members);
  const isPoolMode = d.summary?.quotaMode === 'pool';
  const isSubMode = d.summary?.quotaMode === 'subscription';
  const isLowSample = Boolean(d.summary?.isLowSampleRelative);
  const memberCount = Number(d.summary?.memberCount) || sorted.length || 1;
  const prevExpandedHtml = expandedMemberId
    ? (document.getElementById('detail-cell-' + expandedMemberId)?.innerHTML || '')
    : '';

  tbody.innerHTML = sorted.map((m) => {
    const rawQStatus = m.quotaStatus || 'ok';
    const qStatus = isLowSample && !isPoolMode && !isSubMode ? 'ok' : rawQStatus;
    const qPct = m.quotaPct ?? 100;
    const qUsed = Number(m.quotaUsedPct) || 0;
    const pUsed = Number(m.poolUsedPct) || 0;
    const overDiff = Math.round(Math.max(0, pUsed - qPct) * 10) / 10;
    const overMultiple = qPct > 0 ? Math.round((pUsed / qPct) * 10) / 10 : 0;
    const barW = memberCount <= 1 && !isPoolMode && !isSubMode
      ? (m.usedUsd > 0 ? 100 : 0)
      : (isPoolMode || isSubMode)
        ? Math.min(100, qUsed)
        : Math.min(100, m.usedUsd > 0 ? m.sharePct : 0);
    const isExpanded = expandedMemberId === m.id;
    const isMe = Boolean(myMemberId && m.id === myMemberId);
    const roleTag = m.role === 'manager' ? '<span class="ntag ntag-gray">' + esc(t('roleManagerShort')) + '</span>' : '';
    const meTag = isMe ? '<span class="ntag ntag-me">' + (lang === 'zh' ? '我' : 'You') + '</span>' : '';
    const overTagLabel =
      (isSubMode || isPoolMode) && overMultiple >= 1.5
        ? (lang === 'zh' ? '超出 ' + overMultiple + '×' : 'Over ' + overMultiple + '×')
        : t('over');
    const overTagTip =
      (isSubMode || isPoolMode) && overDiff > 0
        ? (lang === 'zh'
            ? '已消耗总池 ' + pUsed + '%，超出个人限额 ' + qPct + '%（+' + overDiff + '%）'
            : 'Used ' + pUsed + '% of pool vs ' + qPct + '% limit (+' + overDiff + '%)')
        : '';
    const statusTag = qStatus === 'over'
      ? '<span class="ntag ntag-over"' + (overTagTip ? ' title="' + esc(overTagTip) + '"' : '') + '>' + esc(overTagLabel) + '</span>'
      : qStatus === 'warn'
        ? '<span class="ntag ntag-warn">' + esc(t('warn')) + '</span>'
        : '';
    const integrityTag = m.integrityFlags7d > 0
      ? '<span class="ntag ntag-over" title="' + esc(lang === 'zh' ? '近 7 天检测到 ' + m.integrityFlags7d + ' 条异常风险记录，点击该行展开查看具体说明' : m.integrityFlags7d + ' risk event(s) detected in the past 7 days — click row for details') + '">' + (lang === 'zh' ? '风险 ' : 'Risk ') + m.integrityFlags7d + '</span>'
      : '';
    // Only surface non-normal account states as loud pills on Row 1; verified accounts show a clean green check beside email on Row 2.
    const acctAlertTag = m.accountStatus === 'mismatch'
      ? '<span class="ntag ntag-warn" title="' + esc(lang === 'zh' ? '当前已切换到其他 Google 账号，期间用量自动免计' : 'Switched to a non-family Google account; usage excluded') + '">' + esc(t('acctMismatch')) + '</span>'
      : m.accountStatus === 'unknown'
        ? '<span class="ntag ntag-gray" title="' + esc(lang === 'zh' ? '已绑定邮箱指纹，等待客户端下次同步核验' : 'Email bound; awaiting next client sync') + '">' + esc(t('acctPending')) + '</span>'
        : '';

    const quotaSuffix = m.isAutoQuota ? '' : (lang === 'zh' ? ' (指定)' : ' (pin)');
    let meterLeft = '';
    let meterRight = '';
    let meterTip = '';
    if (qStatus === 'pending') {
      meterLeft = '<span class="meter-pct">' + (lang === 'zh' ? '个人份额待核对' : 'Personal share pending') + '</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '分配 ' : 'Limit ') + qPct + '%</span>';
    } else if (isSubMode) {
      meterLeft = '<span class="meter-pct mono ' + esc(qStatus) + '">' + (lang === 'zh' ? '估算 ' : 'Est. ') + pUsed + '%</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '限额 ' : 'Limit ') + qPct + '%' + esc(quotaSuffix) + '</span>';
      const su = m.subscriptionUsage || null;
      const tipLines = [];
      if (su?.gemini?.available) {
        const gPool = Number(su.gemini.memberPoolPct) || 0;
        const gOver = Math.round(Math.max(0, gPool - qPct) * 10) / 10;
        const gMult = qPct > 0 ? Math.round((gPool / qPct) * 10) / 10 : 0;
        tipLines.push(
          (lang === 'zh' ? 'Gemini 周池：已用总池 ' : 'Gemini wk: ') +
            gPool + '% / ' + qPct + '%' +
            (gOver > 0
              ? (lang === 'zh' ? '（超额 +' + gOver + '%，' + (gMult >= 1.5 ? gMult + ' 倍' : (su.gemini.quotaUsedPct || 0) + '%') + '）' : ' (over +' + gOver + '%)')
              : ' (' + (lang === 'zh' ? '达个人限额 ' : '') + (su.gemini.quotaUsedPct || 0) + '%)'),
        );
      }
      if (su?.thirdParty?.available) {
        const tpPool = Number(su.thirdParty.memberPoolPct) || 0;
        const tpOver = Math.round(Math.max(0, tpPool - qPct) * 10) / 10;
        const tpMult = qPct > 0 ? Math.round((tpPool / qPct) * 10) / 10 : 0;
        tipLines.push(
          (lang === 'zh' ? 'Claude 周池：已用总池 ' : 'Claude wk: ') +
            tpPool + '% / ' + qPct + '%' +
            (tpOver > 0
              ? (lang === 'zh' ? '（超额 +' + tpOver + '%，' + (tpMult >= 1.5 ? tpMult + ' 倍' : (su.thirdParty.quotaUsedPct || 0) + '%') + '）' : ' (over +' + tpOver + '%)')
              : ' (' + (lang === 'zh' ? '达个人限额 ' : '') + (su.thirdParty.quotaUsedPct || 0) + '%)'),
        );
      }
      if (m.quotaProvisional) {
        tipLines.push(lang === 'zh' ? '部分成员设备尚未同步至最新观测，当前按已上报用量估算' : 'Estimated from currently reported usage; awaiting remaining device syncs');
      }
      tipLines.push(lang === 'zh' ? '主号周额度重置后限额自动归零，历史用量保留' : 'Limits auto-reset with weekly quota; usage history is kept');
      meterTip = tipLines.join(' · ');
    } else if (isPoolMode) {
      meterLeft = '<span class="meter-pct mono ' + esc(qStatus) + '">' + (lang === 'zh' ? '已用 ' : 'Used ') + pUsed + '%</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '限额 ' : 'Limit ') + qPct + '%' + esc(quotaSuffix) + '</span>';
      meterTip = overDiff > 0
        ? (lang === 'zh' ? '已消耗总池 ' + pUsed + '% / 限额 ' + qPct + '%（超额 +' + overDiff + '%）' : 'Used ' + pUsed + '% of pool / ' + qPct + '% limit (+' + overDiff + '%)')
        : (lang === 'zh' ? '已消耗总池 ' + pUsed + '% / 限额 ' + qPct + '%（达个人限额 ' + qUsed + '%）' : 'Used ' + pUsed + '% of pool / ' + qPct + '% limit (' + qUsed + '%)');
    } else if (memberCount <= 1) {
      meterLeft = '<span class="meter-pct mono" style="color:var(--good)">' + (lang === 'zh' ? '份额 100%' : '100%') + '</span>';
      meterRight = '<span class="meter-cap">' + (lang === 'zh' ? '单成员独享' : 'Solo') + '</span>';
    } else {
      meterLeft = '<span class="meter-pct mono ' + esc(qStatus) + '">' + (m.usedUsd > 0 ? (lang === 'zh' ? '占 ' : 'Share ') + fmtPct(m.sharePct, m.usedUsd) : '0%') + '</span>';
      meterRight = '<span class="meter-cap mono">' + (lang === 'zh' ? '目标 ' : 'Target ') + qPct + '%' + esc(quotaSuffix) + '</span>';
      if (m.usedUsd > 0) {
        meterTip = lang === 'zh'
          ? '占全组 ' + m.sharePct + '% / 目标份额 ' + qPct + '%（约为目标的 ' + qUsed + '%）'
          : m.sharePct + '% of group vs ' + qPct + '% target (' + qUsed + '% of target)';
      }
    }

    const topMod = m.topModels && m.topModels[0];
    const primaryModel = topMod
      ? esc(topMod.model) +
        (topMod.sharePct !== undefined && m.topModels.length > 1 ? ' <span class="mono" style="color:var(--muted);font-weight:400">' + topMod.sharePct + '%</span>' : '') +
        (topMod.isEstimated ? ' <span class="ntag ntag-gray" title="' + esc(estTip) + '">est</span>' : '')
      : '<span style="color:var(--muted)">—</span>';

    const clientParts = [];
    if (m.sources.desktopUsd > 0 && m.sources.cliUsd > 0) {
      clientParts.push('IDE ' + (m.sources.desktopPct ?? 0) + '%');
      clientParts.push('CLI ' + (m.sources.cliPct ?? 0) + '%');
    } else if (m.sources.desktopUsd > 0) {
      clientParts.push('IDE 100%');
    } else if (m.sources.cliUsd > 0) {
      clientParts.push('CLI 100%');
    }
    const fallbackClient = m.lastClientKind === 'extension'
      ? (lang === 'zh' ? '桌面扩展' : 'Desktop IDE')
      : m.lastClientKind === 'cli' ? 'CLI' : '—';
    const clientSub = clientParts.length ? clientParts.join(' / ') : fallbackClient;

    const subParts = [];
    if (isSubMode && (m.poolUsedPct || 0) > 0) subParts.push((lang === 'zh' ? '占周池 ' : 'wk pool ') + (m.poolUsedPct || 0) + '%');
    else if (isPoolMode && m.usedUsd > 0) subParts.push((lang === 'zh' ? '总池 ' : 'pool ') + (m.poolUsedPct || 0) + '%');
    if (hasPlanSplit && m.usedUsd > 0) subParts.push((lang === 'zh' ? '分摊 ' : 'split ') + fmtMoney(m.estPlanSplit, planCur));
    subParts.push((lang === 'zh' ? '参考 ' : 'ref ') + fmtUsd(m.usedUsd));

    const verifiedCheckSvg = '<span class="acct-check-ico" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 8.2L7.1 10.1L11 6.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    const verifiedTip = lang === 'zh' ? 'SHA-256 指纹已核验为家庭组绑定邮箱' : 'Verified Google Family email SHA-256';
    const emailRowItem = m.emailHint
      ? '<span class="member-email-item mono"' + (m.accountStatus === 'verified' ? ' title="' + esc(verifiedTip) + '"' : '') + '>' +
          (m.accountStatus === 'verified' ? verifiedCheckSvg : '') +
          '<span>' + esc(m.emailHint) + '</span>' +
        '</span>'
      : (m.accountStatus === 'verified'
          ? '<span class="member-email-item" style="color:var(--good)" title="' + esc(verifiedTip) + '">' + verifiedCheckSvg + '<span>' + esc(lang === 'zh' ? '家庭组号已核验' : 'Family acct verified') + '</span></span>'
          : '');
    const curServerVer = d.serverVersion || boardServerVersion || adminServerVersion || '';
    const clientVerTag = renderClientVersionTag(m.lastClientKind, m.lastClientVersion, curServerVer, { showUnknown: Boolean(m.lastSeenAt) });

    const fmtDevDate = (ms) => {
      if (!ms || !Number.isFinite(Number(ms))) return '';
      const dt = new Date(Number(ms));
      return (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
    };
    const recentDevs = Array.isArray(m.recentDevices) ? m.recentDevices : [];
    const devTipLines = [];
    if (m.lastDeviceTag) {
      const firstTxt = m.lastDeviceFirstSeenAt ? (lang === 'zh' ? ' · 首次出现 ' : ' · first seen ') + fmtDevDate(m.lastDeviceFirstSeenAt) : '';
      devTipLines.push((lang === 'zh' ? '当前设备 ' : 'Current device ') + m.lastDeviceTag + (m.lastPlatform ? ' (' + m.lastPlatform + ')' : '') + firstTxt);
    }
    if (recentDevs.length > 1) {
      const listTxt = recentDevs
        .map((rd) => rd.tag + (rd.platform ? ' ' + rd.platform : '') + (rd.lastSeenAt ? ' · ' + fmtAgo(rd.lastSeenAt) : ''))
        .join(' / ');
      devTipLines.push((lang === 'zh' ? '已登记 ' + (m.deviceCount || recentDevs.length) + ' 台：' : (m.deviceCount || recentDevs.length) + ' devices: ') + listTxt);
    } else if (m.deviceCount === 1 && m.lastDeviceTag) {
      devTipLines.push(lang === 'zh' ? '仅检测到 1 台已登记设备，换设备后会变更新的设备尾号并提示' : '1 registered device; switching machines updates the device tag');
    }
    const devRowTip = devTipLines.join(' | ');

    const devRowParts = [];
    if (m.lastDeviceTag) {
      devRowParts.push('<span class="dev-tag-chip mono" title="' + esc(devRowTip) + '">' + esc(m.lastDeviceTag) + '</span>');
    }
    if (m.lastPlatform) {
      devRowParts.push('<span class="member-dev-plat mono">' + esc(m.lastPlatform) + '</span>');
    }
    if (m.isNewDevice) {
      devRowParts.push(
        '<span class="ntag ntag-warn" title="' +
          esc(lang === 'zh' ? '24 小时内检测到新的同步设备（' + (m.lastDeviceTag || '') + '）' : 'New sync device seen within 24h (' + (m.lastDeviceTag || '') + ')') +
        '">' + (lang === 'zh' ? '新设备' : 'New dev') + '</span>',
      );
    }
    const geoParts = [];
    if (m.lastCountry) geoParts.push(m.lastCountry);
    if (m.lastCity) geoParts.push(m.lastCity);
    const geoLabel = geoParts.join(' · ');
    if (m.lastMaskedIp && m.lastMaskedIp !== 'local') {
      devRowParts.push('<span class="member-dev-net mono">' + esc(m.lastMaskedIp + (geoLabel ? ' (' + geoLabel + ')' : '')) + '</span>');
    } else if (geoLabel) {
      devRowParts.push('<span class="member-dev-net mono">' + esc(geoLabel) + '</span>');
    }
    if ((m.deviceCount || 0) >= 1) {
      const isMultiDev = (m.deviceCount || 0) >= 2;
      devRowParts.push(
        '<span class="dev-cnt-chip' + (isMultiDev ? ' is-multi' : '') + ' mono" title="' + esc(devRowTip) + '">' +
          esc(m.deviceCount + (lang === 'zh' ? ' 台' : ' dev')) +
        '</span>',
      );
    }
    const devRowHtml = devRowParts.length
      ? '<div class="member-dev-row">' + devRowParts.join('') + '</div>'
      : '';

    let rowHtml = '<tr class="member-row' + (isMe ? ' is-me' : '') + (isExpanded ? ' is-expanded' : '') + '" data-member-id="' + esc(m.id) + '">' +
      '<td><div class="member-cell">' +
        '<span class="toggle-tri' + (isExpanded ? ' open' : '') + '">' + triSvg + '</span>' +
        '<div class="member-info">' +
          '<div class="member-name-row"><span class="dot" style="background:' + esc(m.color) + '"></span><span class="member-name">' + esc(m.name) + '</span>' + roleTag + meTag + clientVerTag + statusTag + acctAlertTag + integrityTag + '</div>' +
          '<div class="member-sub"><span class="meta-chunk"><span class="live-dot ' + (m.online ? 'on' : 'off') + '"></span><span>' + esc(m.online ? t('online') : t('offline')) + ' ' + esc(fmtAgo(m.lastSeenAt)) + '</span></span>' + emailRowItem + '</div>' +
          devRowHtml +
        '</div>' +
      '</div></td>' +
      '<td><div class="meter-box"' + (meterTip ? ' title="' + esc(meterTip) + '"' : '') + '>' +
        '<div class="meter-top">' + meterLeft + meterRight + '</div>' +
        (qStatus === 'pending' ? '' : '<div class="meter-track"><div class="meter-fill ' + esc(qStatus) + '" style="width:' + barW + '%"></div></div>') +
      '</div></td>' +
      '<td class="c"><div class="spend-cell mono">' + fmtPct(m.sharePct, m.usedUsd) + '</div><div class="sub-cell mono">' + subParts.map((p) => '<span class="nw">' + esc(p) + '</span>').join('') + '</div></td>' +
      '<td class="c"><div class="mono" style="font-weight:500">' + fmtTok(m.usedTokens) + '</div><div class="sub-cell mono"><span class="nw">' + m.steps + (lang === 'zh' ? ' 轮' : ' steps') + '</span>' + (m.cacheHitPct > 0 ? '<span class="nw">' + m.cacheHitPct + '% ' + (lang === 'zh' ? '缓存' : 'cache') + '</span>' : '') + '</div></td>' +
      '<td class="c"><div class="model-cell-main">' + primaryModel + '</div><div class="sub-cell mono">' + esc(clientSub) + '</div></td>' +
    '</tr>';
    if (isExpanded) {
      rowHtml += '<tr class="detail-row"><td colspan="5" id="detail-cell-' + esc(m.id) + '"></td></tr>';
    }
    return rowHtml;
  }).join('');
  if (expandedMemberId && prevExpandedHtml) {
    const newBox = document.getElementById('detail-cell-' + expandedMemberId);
    if (newBox) newBox.innerHTML = prevExpandedHtml;
  }
}

function renderBoard(d) {
  if (d.serverVersion) {
    boardServerVersion = d.serverVersion;
    syncDisplayedVersion(d.serverVersion);
  }
  const title = d.boardTitle || 'Antigravity 家庭组';
  document.getElementById('boardTitle').textContent = title;
  document.title = title;
  document.getElementById('updatedLine').textContent = new Date(d.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const s = d.summary || {};
  const tb = d.tokensBreakdown || {};
  const rec = d.creditsReconciliation || {};
  const cyc = d.cycleInfo || {};
  const isPoolMode = s.quotaMode === 'pool';
  const isSubMode = s.quotaMode === 'subscription';
  const maxSeats = d.rules.maxMembers || 6;
  const allPendingWindows = (s.quotaWindows || []).filter((w) => w.status === 'pending');
  const unattributedWindows = allPendingWindows.filter(
    (w) => w.reason === 'no-matching-usage' || (String(w.pool || '').endsWith('weekly') && !(Number(w.tokens) > 0) && !(Number(w.steps) > 0)),
  );
  const weeklyCoveragePending = allPendingWindows.find(
    (w) => String(w.pool || '').endsWith('weekly') && w.reason === 'coverage',
  ) || null;
  const coverageBanner = document.getElementById('coverageBanner');
  coverageBanner.className = unattributedWindows.length ? 'callout show amber-box' : 'callout';
  coverageBanner.textContent = unattributedWindows.length ? (lang === 'zh' ? '家庭额度待核对　' : 'Family quota pending reconciliation · ') +
    unattributedWindows.map((w) => formatPendingWindow(w, lang)).join(' / ') : '';

  if (d.rules && Number.isFinite(Number(d.rules.timezoneOffsetMin))) {
    boardTzOffsetMin = Number(d.rules.timezoneOffsetMin);
  }
  updateRangeTriggerLabel(d.window || null);

  // KPI 1: Hero Usage / Pool %
  const winFromShort = d.window?.fromDate ? fmtShortDate(d.window.fromDate) : '';
  const winToShort = d.window?.toDate ? fmtShortDate(d.window.toDate) : winFromShort;
  const customRangeTitle = winFromShort
    ? (winFromShort === winToShort ? winFromShort : winFromShort + ' – ' + winToShort)
    : (lang === 'zh' ? '自定义范围' : 'Custom range');
  const periodNames = isPoolMode
    ? {
        today: lang === 'zh' ? '今日共享总池已用' : 'Today pool used',
        yesterday: lang === 'zh' ? '昨日共享总池已用' : 'Yesterday pool used',
        '7d': lang === 'zh' ? '近 7 天共享总池已用' : '7d pool used',
        cycle: lang === 'zh' ? '本周期共享总池已用' : 'Cycle pool used',
        '30d': lang === 'zh' ? '近 30 天共享总池已用' : '30d pool used',
        custom: lang === 'zh' ? customRangeTitle + ' 共享总池已用' : customRangeTitle + ' pool used',
      }
    : {
        today: lang === 'zh' ? '今日家庭组总用量' : 'Today family usage',
        yesterday: lang === 'zh' ? '昨日家庭组总用量' : 'Yesterday family usage',
        '7d': lang === 'zh' ? '近 7 天家庭组总用量' : '7-day family usage',
        cycle: lang === 'zh' ? '本周期家庭组总用量' : 'Cycle family usage',
        '30d': lang === 'zh' ? '近 30 天家庭组总用量' : '30-day family usage',
        custom: lang === 'zh' ? customRangeTitle + ' 家庭组总用量' : customRangeTitle + ' usage',
      };
  document.getElementById('heroEyebrow').textContent = periodNames[d.period] || t('heroSpend');
  const mq = d.masterSubscriptionQuota || null;
  const pickNextReset = (aAt, aIn, bAt, bIn) => {
    const cands = [];
    if (aAt && Number(aIn) > 0) cands.push({ resetAt: Number(aAt), resetInMs: Number(aIn) });
    if (bAt && Number(bIn) > 0) cands.push({ resetAt: Number(bAt), resetInMs: Number(bIn) });
    cands.sort((x, y) => x.resetAt - y.resetAt);
    return cands[0] || null;
  };
  const gMq = mq?.gemini || {};
  const tpMq = mq?.thirdParty || {};
  const next5h = mq?.configured
    ? pickNextReset(gMq.fiveHourResetAt, gMq.fiveHourResetInMs, tpMq.fiveHourResetAt, tpMq.fiveHourResetInMs)
    : null;
  const nextWk = mq?.configured
    ? pickNextReset(gMq.weeklyResetAt, gMq.weeklyResetInMs, tpMq.weeklyResetAt, tpMq.weeklyResetInMs)
    : null;
  const has5hData = Boolean(mq?.configured && (gMq.fiveHourPct != null || tpMq.fiveHourPct != null));
  const hasWkData = Boolean(mq?.configured && (gMq.weeklyPct != null || tpMq.weeklyPct != null));
  const subResetCd = nextWk ? fmtResetCountdown(nextWk.resetInMs) : (isSubMode ? fmtResetCountdown(s.quotaResetInMs) : '');
  const heroResetEl = document.getElementById('heroPacingReset');
  if (heroResetEl) {
    if (mq?.configured && (has5hData || hasWkData)) {
      const parts = [];
      const tipParts = [];
      if (has5hData) {
        if (next5h) {
          const cd5 = fmtResetCountdown(next5h.resetInMs);
          const tm5 = fmtResetTimeShort(next5h.resetAt, false);
          parts.push('5h ' + cd5 + ' (' + tm5 + ')');
          tipParts.push((lang === 'zh' ? '5 小时重置：' : '5h reset: ') + new Date(next5h.resetAt).toLocaleString() + ' (' + cd5 + ')');
        } else {
          parts.push(lang === 'zh' ? '5h 满额' : '5h full');
          tipParts.push(lang === 'zh' ? '5 小时额度：满额待触发' : '5h quota: full / ready');
        }
      }
      if (hasWkData) {
        const wkLblShort = lang === 'zh' ? '周 ' : 'Wk ';
        if (nextWk) {
          const cdW = fmtResetCountdown(nextWk.resetInMs);
          const tmW = fmtResetTimeShort(nextWk.resetAt, true);
          parts.push(wkLblShort + cdW + ' (' + tmW + ')');
          tipParts.push((lang === 'zh' ? '周额度重置：' : 'Weekly reset: ') + new Date(nextWk.resetAt).toLocaleString() + ' (' + cdW + ')');
        } else {
          parts.push(lang === 'zh' ? '周 满额' : 'Wk full');
          tipParts.push(lang === 'zh' ? '周额度：满额待触发' : 'Weekly quota: full / ready');
        }
      }
      heroResetEl.textContent = parts.join(' · ');
      heroResetEl.title = tipParts.join('\\n');
    } else {
      heroResetEl.textContent = cyc.nextResetLabel
        ? (lang === 'zh' ? cyc.nextResetLabel + ' 重置 (' + cyc.daysRemaining + 'd)' : 'Resets ' + cyc.nextResetLabel)
        : '';
      heroResetEl.title = '';
    }
  }

  if (isPoolMode) {
    document.getElementById('heroTotalUsd').textContent = (s.poolUsedPct ?? 0) + '%';
    document.getElementById('heroCapContext').textContent = lang === 'zh'
      ? '总池 ' + Number(s.poolTotalCredits || 0).toLocaleString() + ' Credits · 折算参考 ' + fmtUsd(s.totalUsd)
      : Number(s.poolTotalCredits || 0).toLocaleString() + ' Credits · ref ' + fmtUsd(s.totalUsd);
  } else {
    document.getElementById('heroTotalUsd').textContent = fmtTok(s.totalTokens) + ' Tokens';
    const planExtra = Number(d.rules?.monthlyPlanCost || 0) > 0
      ? ' · ' + (lang === 'zh' ? '月费 ' : 'plan ') + fmtMoney(d.rules.monthlyPlanCost, d.rules.monthlyPlanCurrency)
      : '';
    document.getElementById('heroCapContext').textContent = lang === 'zh'
      ? (s.totalSteps || 0) + ' 轮 · 参考 ' + fmtUsd(s.totalUsd) + planExtra
      : (s.totalSteps || 0) + ' steps · ref ' + fmtUsd(s.totalUsd) + planExtra;
  }

  const deltaEl = document.getElementById('heroDeltaBadge');
  if (deltaEl) {
    const cmp = d.comparison || {};
    const dPct = cmp.deltaUsdPct;
    const cmpLblMap = lang === 'zh'
      ? { yesterday: '较昨日', prevDay: '较前日', prev7d: '较前7天', prev30d: '较前30天', prevCycle: '较上周期', prevRange: '较上期' }
      : { yesterday: 'vs yest', prevDay: 'vs prev', prev7d: 'vs prev 7d', prev30d: 'vs prev 30d', prevCycle: 'vs prev', prevRange: 'vs prev' };
    if (dPct !== null && dPct !== undefined && Number(cmp.prevTotalUsd || 0) >= 0.05 && Number(s.totalUsd || 0) > 0) {
      const sign = dPct > 0 ? '↑ +' : dPct < 0 ? '↓ ' : '';
      deltaEl.className = 'delta-badge mono' + (dPct > 5 ? ' up' : dPct < -5 ? ' down' : '');
      deltaEl.textContent = sign + Math.round(dPct) + '% ' + (cmpLblMap[cmp.labelKey] || '');
      deltaEl.style.display = 'inline-flex';
    } else {
      deltaEl.style.display = 'none';
    }
  }

  // KPI 2: Quota Balance & Online Seats
  const overCnt = Number(s.overQuotaCount) || 0;
  const warnCnt = Number(s.warnQuotaCount) || 0;
  const isLowSample = Boolean(s.isLowSampleRelative);
  let quotaCls = overCnt > 0 ? 'ntag-over' : warnCnt > 0 ? 'ntag-warn' : 'ntag-good';
  let quotaText = overCnt > 0
    ? (lang === 'zh' ? overCnt + ' 人超出份额' : overCnt + ' over share')
    : warnCnt > 0
      ? (lang === 'zh' ? warnCnt + ' 人略超份额' : warnCnt + ' above share')
      : (lang === 'zh' ? '份额均衡' : 'Balanced');
  if (isLowSample && !isPoolMode && !isSubMode && (overCnt > 0 || warnCnt > 0 || s.totalUsd === 0)) {
    quotaCls = s.totalUsd > 0 ? 'ntag-gray' : 'ntag-good';
    quotaText = s.totalUsd > 0
      ? (lang === 'zh' ? '早期样本 · 暂不预警' : 'Early sample')
      : (lang === 'zh' ? '当前窗口无消耗' : 'No usage yet');
  }
  const pendingQuotaCnt = Number(s.pendingQuotaCount) || 0;
  document.getElementById('kpiSeatsBadge').textContent =
    (lang === 'zh' ? '在线 ' : 'Online ') + (s.onlineCount || 0) + '/' + (s.memberCount || 0) + ' (' + maxSeats + ')';
  if (pendingQuotaCnt > 0 && pendingQuotaCnt >= (s.memberCount || 0) && !overCnt && !warnCnt) {
    quotaCls = 'ntag-warn';
    quotaText = lang === 'zh' ? '个人份额待核对' : 'Personal shares pending';
  }
  document.getElementById('kpiQuotaMain').innerHTML =
    '<span class="ntag ' + quotaCls + '" style="font-size:12.5px;padding:3px 10px">' + esc(quotaText) + '</span>';
  const hasCustomQuota = (d.members || []).some((m) => !m.isAutoQuota);
  const equalShareLbl = s.memberCount > 0 ? (Math.round((100 / s.memberCount) * 10) / 10) + '%' : '100%';
  const hasOffline = (s.memberCount || 0) > (s.onlineCount || 0);
  const covNote = weeklyCoveragePending
    ? (lang === 'zh'
        ? ' · ' + weeklyCoveragePending.coveredMembers + '/' + weeklyCoveragePending.memberCount + ' 已核对最新观测'
        : ' · ' + weeklyCoveragePending.coveredMembers + '/' + weeklyCoveragePending.memberCount + ' synced')
    : '';
  document.getElementById('kpiQuotaSub').textContent = isSubMode
    ? (hasCustomQuota
        ? (lang === 'zh' ? '按同模型池上报用量估算个人份额' : 'Estimates use reported usage in each pool')
        : (lang === 'zh' ? '按主号周额度自动均分 · ' + equalShareLbl + '/人' : 'Master weekly quota · ' + equalShareLbl + ' each')) +
      covNote +
      (hasOffline && !covNote ? (lang === 'zh' ? ' · 含离线成员' : ' · offline members') : '')
    : isLowSample && !isPoolMode && s.totalUsd > 0
      ? (lang === 'zh' ? '总额达 $5 且多人活跃后启用份额预警' : 'Alerts activate once spend ≥ $5')
      : hasCustomQuota
        ? (lang === 'zh' ? '按自定义配额比例核算' : 'Custom percentage split')
        : (lang === 'zh' ? '自动均分 · 每人 ' + equalShareLbl : 'Auto-equal · ' + equalShareLbl + ' each');

  // KPI 3: Cache Hit & Client Split %
  document.getElementById('kpiCacheVal').textContent = tb.totalTokens > 0 ? (tb.cacheHitPct || 0) + '%' : '—';
  document.getElementById('kpiClientSplit').textContent = s.totalUsd > 0
    ? 'IDE ' + (tb.desktopSharePct || 0) + '% · CLI ' + (tb.cliSharePct || 0) + '%'
    : '';
  document.getElementById('kpiCacheSub').textContent = tb.cacheSavedUsd > 0
    ? (lang === 'zh' ? '省约参考 ' : 'Saved ref ') + fmtUsd(tb.cacheSavedUsd) + ((tb.thinkingTokens || 0) > 0 ? (lang === 'zh' ? ' · 思考 ' : ' · Think ') + fmtTok(tb.thinkingTokens) : '')
    : (lang === 'zh' ? 'Input + Cache 复用效率' : 'Prompt cache efficiency');

  // KPI 4: Master Account Subscription Quota (5h / Weekly live remaining %)
  const k4Title = document.getElementById('kpiMasterTitle');
  const k4Meta = document.getElementById('kpiMasterMeta');
  const k4Body = document.getElementById('kpiMasterBody');
  const k4Sub = document.getElementById('kpiMasterSub');
  if (k4Title) k4Title.textContent = t('kpiMaster');
  if (mq && mq.configured) {
    const rawTier = (mq.planTier || '').trim();
    const shortTier = rawTier.startsWith('Google AI ') ? rawTier.slice(10).trim() : (rawTier || 'Plan');
    const syncAge = fmtAgo(mq.observedAt || mq.updatedAt);
    if (k4Meta) {
      k4Meta.style.color = mq.stale ? 'var(--warn)' : 'var(--muted)';
      k4Meta.innerHTML = '<span class="mq-tier-pill">' + esc(shortTier) + '</span> ' + esc(syncAge);
    }
    const renderSlot = (winLbl, pct, resetMs, resetAt) => {
      const hasVal = pct !== null && pct !== undefined;
      const cls = mqHealthCls(pct);
      const valStr = hasVal ? Math.round(Number(pct)) + '%' : '—';
      const cd = fmtResetCountdown(resetMs);
      const exactTm = resetAt && Number(resetMs) > 0 ? new Date(Number(resetAt)).toLocaleString() : '';
      const tip = cd
        ? (lang === 'zh' ? cd + ' 后重置' + (exactTm ? '（' + exactTm + '）' : '') : 'resets in ' + cd + (exactTm ? ' (' + exactTm + ')' : ''))
        : '';
      return '<div class="mq-slot" title="' + esc(tip) + '">' +
        '<div class="mq-slot-top"><span>' + esc(winLbl) + (cd ? ' ' + esc(cd) : '') + '</span><strong class="mono ' + cls + '">' + esc(valStr) + '</strong></div>' +
        '<div class="mq-track"><div class="mq-fill ' + cls + '" style="width:' + (hasVal ? Math.max(0, Math.min(100, Number(pct))) : 0) + '%"></div></div>' +
      '</div>';
    };
    const g = mq.gemini || {};
    const tp = mq.thirdParty || {};
    const wkLbl = lang === 'zh' ? '周' : 'wk';
    if (k4Body) {
      k4Body.innerHTML =
        '<div class="mq-bars">' +
          '<div class="mq-row"><span class="mq-fam">Gemini</span>' +
            renderSlot('5h', g.fiveHourPct, g.fiveHourResetInMs, g.fiveHourResetAt) +
            renderSlot(wkLbl, g.weeklyPct, g.weeklyResetInMs, g.weeklyResetAt) +
          '</div>' +
          '<div class="mq-row"><span class="mq-fam">Claude</span>' +
            renderSlot('5h', tp.fiveHourPct, tp.fiveHourResetInMs, tp.fiveHourResetAt) +
            renderSlot(wkLbl, tp.weeklyPct, tp.weeklyResetInMs, tp.weeklyResetAt) +
          '</div>' +
        '</div>';
    }
    if (k4Sub) {
      k4Sub.className = 'kpi-sub mono mq-sub';
      k4Sub.style.color = '';
      let syncLabel = '';
      if (mq.syncMode === 'collaborative' && mq.latestContributorName) {
        syncLabel = lang === 'zh'
          ? (mq.contributorCount > 1
              ? '成员 ' + mq.latestContributorName + ' 等 ' + mq.contributorCount + ' 人协同'
              : '成员 ' + mq.latestContributorName + ' 协同同步')
          : (mq.contributorCount > 1
              ? 'Synced by ' + mq.contributorCount + ' members'
              : 'Synced via ' + mq.latestContributorName);
      } else if (mq.syncMode === 'reconciled' && mq.contributorCount > 1) {
        syncLabel = lang === 'zh' ? mq.contributorCount + ' 人协同校准' : mq.contributorCount + '-way reconciled';
      } else if (!mq.stale && (!mq.syncMode || mq.syncMode === 'master')) {
        syncLabel = lang === 'zh' ? '主号实时同步' : 'Synced from master';
      }

      const rows = [];
      if (mq.accountLabel || syncLabel) {
        rows.push(
          '<div class="mq-sub-row">' +
            (mq.accountLabel ? '<span class="mq-sub-acct">' + esc(mq.accountLabel) + '</span>' : '') +
            (syncLabel ? '<span class="mq-sub-item">' + esc(syncLabel) + '</span>' : '') +
          '</div>',
        );
      }
      if (mq.stale) {
        rows.push(
          '<div class="mq-sub-row"><span class="mq-sub-item warn">' +
            esc(lang === 'zh' ? '缓存偏旧 · 待后台刷新' : 'Stale · awaiting auto-refresh') +
          '</span></div>',
        );
      } else if (next5h || nextWk) {
        const resetCls = mq.status === 'limited' ? ' danger' : (mq.status === 'low' ? ' warn' : '');
        rows.push(
          '<div class="mq-sub-row">' +
            (next5h ? '<span class="mq-sub-item' + resetCls + '">' + esc((lang === 'zh' ? '5h重置 ' : '5h reset ') + fmtResetTimeShort(next5h.resetAt, false)) + '</span>' : '') +
            (nextWk ? '<span class="mq-sub-item' + resetCls + '">' + esc((lang === 'zh' ? '周重置 ' : 'Wk reset ') + fmtResetTimeShort(nextWk.resetAt, true)) + '</span>' : '') +
          '</div>',
        );
      }
      k4Sub.innerHTML = rows.join('');
    }
  } else {
    if (k4Meta) {
      k4Meta.style.color = 'var(--primary)';
      k4Meta.textContent = t('bindMasterLink');
    }
    if (k4Body) {
      k4Body.innerHTML = '<div class="kpi-val-row"><div class="kpi-val" style="font-size:18px;color:var(--muted)">' + (lang === 'zh' ? '待任意成员同步' : 'Awaiting sync') + '</div></div>';
    }
    if (k4Sub) {
      k4Sub.className = 'kpi-sub mono';
      k4Sub.style.color = 'var(--muted)';
      k4Sub.textContent = lang === 'zh' ? '主号或任一已核验成员使用 agy 后自动捕获' : 'Auto-captured when master or any verified member uses agy';
    }
  }

  // Rules caption in Member Panel Header
  document.getElementById('rulesLine').textContent = isSubMode
    ? (lang === 'zh'
        ? '上限 ' + maxSeats + ' 人 · ' + (subResetCd ? '主号周额度 ' + subResetCd + ' 后自动重置' : '限额随主号周额度自动重置') + '（历史用量保留）· 点击成员展开'
        : 'Max ' + maxSeats + ' · ' + (subResetCd ? 'weekly quota resets in ' + subResetCd : 'auto-resets with master quota') + ' (history kept) · click row to expand')
    : (lang === 'zh'
        ? '上限 ' + maxSeats + ' 人 · 限额随主号周额度自动重置（历史用量保留）· 点击表头排序 / 点击成员展开'
        : 'Max ' + maxSeats + ' · limits reset with master quota (history kept) · click row to expand');

  // Master Low-Quota Callout Strip
  const banner = document.getElementById('reconcileBanner');
  const warnSvg = '<svg class="callout-icon" viewBox="0 0 16 16" fill="none"><path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.4V9.5M8 11.4V11.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  if (mq && mq.configured && (mq.status === 'limited' || mq.status === 'low')) {
    const isLim = mq.status === 'limited';
    banner.className = isLim ? 'callout show warn-box' : 'callout show amber-box';
    const g = mq.gemini || {};
    const tp = mq.thirdParty || {};
    const parts = [];
    if (g.weeklyPct !== null && g.weeklyPct !== undefined) {
      parts.push('Gemini ' + (lang === 'zh' ? '周 ' : 'wk ') + g.weeklyPct + '%' + (g.weeklyResetInMs ? ' (' + fmtResetCountdown(g.weeklyResetInMs) + ')' : '') + (g.fiveHourPct !== null ? ' · 5h ' + g.fiveHourPct + '%' : ''));
    }
    if (tp.weeklyPct !== null && tp.weeklyPct !== undefined && (tp.weeklyPct <= 20 || (tp.fiveHourPct !== null && tp.fiveHourPct <= 20))) {
      parts.push('Claude ' + (lang === 'zh' ? '周 ' : 'wk ') + tp.weeklyPct + '%' + (tp.fiveHourPct !== null ? ' · 5h ' + tp.fiveHourPct + '%' : ''));
    }
    banner.innerHTML = warnSvg +
      '<div><span class="callout-strong">' +
      (isLim
        ? (lang === 'zh' ? '主号订阅额度已达上限：' : 'Master subscription limit reached: ')
        : (lang === 'zh' ? '主号订阅额度偏低：' : 'Master subscription quota low: ')) +
      '</span>' + esc(parts.join(' | ')) + '</div>';
  } else {
    banner.className = 'callout';
    banner.innerHTML = '';
  }

  // Proportional Share Ribbon
  const ribbon = document.getElementById('shareRibbon');
  const legend = document.getElementById('shareLegend');
  const activeSpenders = (d.members || []).filter((m) => m.usedUsd > 0);
  if (!activeSpenders.length) {
    ribbon.innerHTML = '';
    const jumpBtns = d.period === 'today'
      ? ' <button type="button" class="empty-quick-btn" data-quick-period="yesterday">' + (lang === 'zh' ? '查看昨日' : 'Yesterday') + '</button>' +
        ' <button type="button" class="empty-quick-btn" data-quick-period="7d">' + (lang === 'zh' ? '查看近 7 天' : 'Last 7d') + '</button>'
      : ' <button type="button" class="empty-quick-btn" data-quick-period="30d">' + (lang === 'zh' ? '查看近 30 天' : 'Last 30d') + '</button>';
    legend.innerHTML = '<span style="color:var(--muted)">' + (lang === 'zh' ? '当前窗口暂无用量记录' : 'No usage recorded in this window yet') + '</span>' + jumpBtns;
  } else {
    ribbon.innerHTML = activeSpenders.map((m) =>
      '<div class="ribbon-seg" data-jump-member="' + esc(m.id) + '" style="width:' + Math.max(1.5, m.sharePct) + '%;background:' + esc(m.color) + '" title="' + esc(m.name) + ' · ' + esc(t('colUsd')) + ' ' + fmtPct(m.sharePct, m.usedUsd) + '"></div>'
    ).join('');
    legend.innerHTML = '<span title="' + esc(t('reportedShareHelp')) + '">' + esc(t('colUsd')) + '</span>' + activeSpenders.slice(0, 6).map((m) =>
      '<span class="legend-item"><span class="dot" style="background:' + esc(m.color) + '"></span><span>' + esc(m.name) + '</span><strong class="mono" style="color:var(--ink);font-weight:500">' + fmtPct(m.sharePct, m.usedUsd) + '</strong>' +
      '</span>'
    ).join('');
  }

  lastBoardMembers = {};
  (d.members || []).forEach((m) => { lastBoardMembers[m.id] = m; });
  renderMemberRows(d);
  renderActivityChart(d);
  renderModelBreakdown(d);
}

function renderModelBreakdown(d) {
  const focus = focusedMemberDetail && expandedMemberId === focusedMemberDetail.id ? focusedMemberDetail : null;
  const models = focus ? (focus.modelBreakdown || []) : (d.modelBreakdown || []);
  const tb = focus ? (focus.tokensBreakdown || {}) : (d.tokensBreakdown || {});

  const subCap = document.getElementById('modelSubCaption');
  if (subCap) {
    const pSrc = d.rules?.pricingSource || 'builtin';
    subCap.textContent = focus
      ? (lang === 'zh' ? focus.name + ' · 三级定价 (' + pSrc + ')' : focus.name + ' · ' + pSrc)
      : (lang === 'zh' ? '三级定价 (' + pSrc + ') · $/1M In/Out/Cache' : '3-tier (' + pSrc + ') · $/1M');
  }
  const ml = document.getElementById('modelList');
  const estTip = lang === 'zh' ? '未知新模型枚举，按保守参考单价估算' : 'Fallback model pricing';
  if (!models.length) {
    ml.innerHTML = '<div style="color:var(--muted);font-size:12px;padding:12px 0">' + (lang === 'zh' ? '当前窗口暂无模型使用记录' : 'No model usage in this window yet') + '</div>';
  } else {
    ml.innerHTML = models.slice(0, 5).map((m, i) => {
      const c = CURSOR_TIMELINE_COLORS[i % CURSOR_TIMELINE_COLORS.length];
      const barPct = m.usd > 0 ? Math.max(2, Math.min(100, m.sharePct)) : 0;
      const rateStr = m.rate ? fmtRateShort(m.rate) : '';
      const metaLeft = (m.tokens > 0 ? fmtTok(m.tokens) : '') + (m.steps > 0 ? (m.tokens > 0 ? ' · ' : '') + m.steps + (lang === 'zh' ? ' 轮' : ' steps') : '');
      const rowTitle = rateStr ? (lang === 'zh' ? '生效单价 (每 1M In/Out/Cache)：' : 'Rate per 1M: ') + rateStr : '';
      return '<div title="' + esc(rowTitle) + '">' +
        '<div class="model-row">' +
          '<span class="model-name"><span class="dot" style="background:' + c + '"></span><span class="model-name-text">' + esc(m.model) + (m.isEstimated ? ' <span class="ntag ntag-gray" title="' + esc(estTip) + '">est</span>' : '') + '</span></span>' +
          '<span class="mono" style="font-size:11.5px;white-space:nowrap;flex-shrink:0"><strong style="color:var(--ink);font-weight:500">' + fmtPct(m.sharePct, m.usd) + '</strong> <span style="color:var(--muted)">(' + fmtUsd(m.usd) + ')</span></span>' +
        '</div>' +
        '<div class="meter-track"><div class="meter-fill" style="width:' + barPct + '%;background:' + c + '"></div></div>' +
        (metaLeft || rateStr ? '<div class="model-meta mono"><span>' + esc(metaLeft) + '</span><span>' + esc(rateStr) + '</span></div>' : '') +
      '</div>';
    }).join('');
  }

  // Token Composition Strip using Cursor Timeline Pastels (#9fc9a2 mint, #9fbbe0 blue, #dfa88f peach)
  const tokEl = document.getElementById('tokenMixBar');
  if (tb.totalTokens > 0) {
    const inPct = Math.round((tb.inputTokens / tb.totalTokens) * 1000) / 10;
    const outPct = Math.round((tb.outputTokens / tb.totalTokens) * 1000) / 10;
    const cachePct = Math.max(0, Math.round((tb.cacheReadTokens / tb.totalTokens) * 1000) / 10);
    const thinkPart = (tb.thinkingTokens || 0) > 0
      ? '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-edit)"></span>Think ' + fmtTok(tb.thinkingTokens) + '</span>'
      : '';
    tokEl.innerHTML =
      '<div class="tok-strip">' +
        '<div class="tok-strip-head">' +
          '<span style="font-weight:500;color:var(--body)">' + esc(lang === 'zh' ? 'Token 构成' : 'Token mix') + '</span>' +
          '<span class="mono" style="color:var(--good)">' + (tb.cacheHitPct || 0) + '% ' + esc(lang === 'zh' ? '缓存命中' : 'cache hit') + '</span>' +
        '</div>' +
        '<div class="tok-bar">' +
          (tb.cacheReadTokens > 0 ? '<span style="width:' + Math.max(1, cachePct) + '%;background:var(--tl-grep)" title="Cache Read ' + fmtTok(tb.cacheReadTokens) + ' (' + fmtUsd(tb.cacheReadUsd) + ')"></span>' : '') +
          (tb.inputTokens > 0 ? '<span style="width:' + Math.max(1, inPct) + '%;background:var(--tl-read)" title="Input ' + fmtTok(tb.inputTokens) + ' (' + fmtUsd(tb.inputUsd) + ')"></span>' : '') +
          (tb.outputTokens > 0 ? '<span style="width:' + Math.max(1, outPct) + '%;background:var(--tl-thinking)" title="Output ' + fmtTok(tb.outputTokens) + ' (' + fmtUsd(tb.outputUsd) + ')"></span>' : '') +
        '</div>' +
        '<div class="tok-legend mono">' +
          '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-grep)"></span>Cache ' + fmtTok(tb.cacheReadTokens) + '</span>' +
          '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-read)"></span>In ' + fmtTok(tb.inputTokens) + '</span>' +
          '<span class="legend-item"><span class="dot" style="width:6px;height:6px;background:var(--tl-thinking)"></span>Out ' + fmtTok(tb.outputTokens) + '</span>' +
          thinkPart +
        '</div>' +
      '</div>';
  } else {
    tokEl.innerHTML = '';
  }
}

// Admin API helpers
async function adminReq(path, opts = {}) {
  const hdrs = { 'Content-Type': 'application/json', 'X-Requested-With': 'agy-family', ...(opts.headers || {}) };
  if (adminKey) hdrs['X-Admin-Key'] = adminKey;
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...opts,
    redirect: 'error',
    headers: hdrs,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'HTTP ' + res.status);
  return json;
}

function showInvite(uri, name) {
  latestInviteUri = uri;
  const cliOneLiner = 'npm i -g agy-family && agy-family join "' + uri + '"';
  const box = document.getElementById('newInviteOut');
  box.style.display = 'block';
  box.innerHTML =
    '<div style="margin-bottom:6px;color:var(--ink);font-family:var(--font-sans);font-weight:600">' + esc(name) + ' — ' +
    (lang === 'zh' ? '专属接入命令（仅显示一次 · 桌面 IDE 与 CLI 通用）' : 'Personal 1-line setup (shown once · IDE & CLI)') + '</div>' +
    '<div id="inviteUriText" style="color:var(--body)">' + esc(cliOneLiner) + '</div>' +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' +
      '<button class="btn btn-sm btn-primary" id="copyCliCmdBtn">' + esc(lang === 'zh' ? '复制一行接入命令 (IDE + CLI)' : 'Copy 1-line setup (IDE + CLI)') + '</button>' +
      '<button class="btn btn-sm" id="copyInviteBtn">' + esc(t('copyInvite')) + '</button>' +
    '</div>';
  const bindCopyBtn = (btnId, textToCopy, toastMsg) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const origLabel = btn.textContent;
    btn.addEventListener('click', async () => {
      try {
        await copyText(textToCopy);
        btn.textContent = '✓ ' + t('copied');
        showToast(toastMsg, 'ok');
        setTimeout(() => {
          if (btn.isConnected) btn.textContent = origLabel;
        }, 2200);
      } catch {
        const uriEl = document.getElementById('inviteUriText');
        if (uriEl && window.getSelection) {
          const range = document.createRange();
          range.selectNodeContents(uriEl);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        showToast(lang === 'zh' ? '已自动全选，请按 Cmd+C / Ctrl+C 复制' : 'Selected — press Cmd+C / Ctrl+C to copy', 'err');
      }
    });
  };
  bindCopyBtn(
    'copyCliCmdBtn',
    cliOneLiner,
    lang === 'zh' ? '已复制一行接入命令到剪贴板' : 'Copied 1-line setup command',
  );
  bindCopyBtn(
    'copyInviteBtn',
    latestInviteUri,
    lang === 'zh' ? '已复制专属邀请码到剪贴板' : 'Copied invite URI',
  );
}

function setAdminUnlockedState(unlocked) {
  const modal = document.getElementById('adminModal');
  if (modal) modal.classList.toggle('is-locked', !unlocked);
  const authBox = document.getElementById('adminAuthBox');
  const contentBox = document.getElementById('adminContent');
  const lockBtn = document.getElementById('adminLockBtn');
  if (authBox) authBox.style.display = unlocked ? 'none' : 'block';
  if (contentBox) contentBox.style.display = unlocked ? 'block' : 'none';
  if (lockBtn) lockBtn.style.display = unlocked ? 'inline-flex' : 'none';
}

async function loadAdmin() {
  const authBox = document.getElementById('adminAuthBox');
  const contentBox = document.getElementById('adminContent');
  const loadBox = document.getElementById('adminLoadingBox');
  const loadTxt = document.getElementById('adminLoadingText');
  const showLoader = contentBox && contentBox.style.display === 'none';
  if (showLoader && loadBox) {
    if (loadTxt) loadTxt.textContent = lang === 'zh' ? '正在加载家庭组管理数据...' : 'Loading family console...';
    if (authBox) authBox.style.display = 'none';
    loadBox.classList.add('show');
  }
  let data;
  try {
    data = await adminReq('/api/admin/overview');
  } catch (err) {
    if (loadBox) loadBox.classList.remove('show');
    if (showLoader) setAdminUnlockedState(false);
    throw err;
  }
  if (loadBox) loadBox.classList.remove('show');
  setAdminUnlockedState(true);
  updateAdminHeaderTitle();

  document.getElementById('setBoardTitle').value = data.settings.boardTitle || '';
  const amSel = document.getElementById('setAccessMode');
  if (amSel) amSel.value = data.settings.boardAccessMode === 'cli-only' ? 'cli-only' : 'public';
  const meSel = document.getElementById('setMaskEmail');
  if (meSel) meSel.value = data.settings.maskPublicEmail ? 'true' : 'false';
  const miSel = document.getElementById('setMaskIp');
  if (miSel) miSel.value = data.settings.maskPublicIp ? 'true' : 'false';
  document.getElementById('setWarnPct').value = data.settings.warnPct ?? 80;
  document.getElementById('setOfflineHrs').value = data.settings.offlineAlertHours ?? 48;
  const syncIntervalInput = document.getElementById('setSyncInterval');
  if (syncIntervalInput) syncIntervalInput.value = data.settings.syncIntervalSeconds ?? 180;
  const tzSel = document.getElementById('setTimezone');
  const tzVal = String(data.settings.timezoneOffsetMin ?? 480);
  if (!Array.from(tzSel.options).some((o) => o.value === tzVal)) {
    const opt = document.createElement('option');
    opt.value = tzVal;
    opt.textContent = 'UTC' + (Number(tzVal) >= 0 ? '+' : '') + (Number(tzVal) / 60);
    tzSel.appendChild(opt);
  }
  tzSel.value = tzVal;
  document.getElementById('setViewKey').value = data.settings.boardViewKey || '';
  const minVerInput = document.getElementById('setMinClientVer');
  if (minVerInput) minVerInput.value = data.settings.minClientVersion || '';
  document.getElementById('setWebhookType').value = data.settings.webhookType || 'auto';
  document.getElementById('setWebhookUrl').value = data.settings.webhookUrl || '';
  const pc = data.settings.pricingCache;
  const pcEl = document.getElementById('pricingCacheStatus');
  if (pcEl) {
    const cnt = pc && pc.rates ? Object.keys(pc.rates).length : 0;
    pcEl.textContent = cnt > 0
      ? (lang === 'zh'
          ? '当前源：' + (pc.source || 'models.dev') + ' · 已缓存 ' + cnt + ' 个模型 · 更新于 ' + fmtAgo(pc.fetchedAt)
          : 'Source: ' + (pc.source || 'models.dev') + ' · ' + cnt + ' models · ' + fmtAgo(pc.fetchedAt))
      : (lang === 'zh' ? '当前源：内置校准表（点右侧按钮可立即同步 models.dev）' : 'Source: built-in calibrated table');
  }
  if (pendingAdminTab) {
    activateAdminTab(pendingAdminTab);
    pendingAdminTab = '';
  }

  adminMembersCache = data.members || [];
  adminPricingTable = data.pricingTable || [];
  adminCustomPricing = (data.settings.customPricing && typeof data.settings.customPricing === 'object') ? { ...data.settings.customPricing } : {};
  adminServerVersion = data.serverVersion || '';
  if (document.getElementById('pricingEditorBox')?.classList.contains('open')) {
    renderPricingEditor();
  }

  // Auto-select the next unused palette color for the "Add member" form
  const memberPalette = ['#f54e00', '#1f8a65', '#3b7dd8', '#8b5cf6', '#c08532', '#cf2d56'];
  const usedColorSet = new Set(adminMembersCache.map((m) => String(m.color || '').toLowerCase()));
  const nextAutoColor = memberPalette.find((c) => !usedColorSet.has(c)) || memberPalette[adminMembersCache.length % memberPalette.length];
  const colorInputEl = document.getElementById('newMemberColor');
  if (colorInputEl) {
    colorInputEl.value = nextAutoColor;
    syncColorPresetRing(nextAutoColor);
  }
  const maxMembers = data.maxMembers || 6;
  const seatsHint = document.getElementById('memberSeatsHint');
  if (seatsHint) {
    seatsHint.textContent = adminMembersCache.length + ' / ' + maxMembers + (lang === 'zh' ? ' 席位' : ' seats');
  }
  const activeAdminMembers = adminMembersCache.filter((m) => m.active);
  const pinnedMembers = activeAdminMembers.filter((m) => m.quota_pct != null && Number(m.quota_pct) > 0);
  const autoMembers = activeAdminMembers.filter((m) => m.quota_pct == null || Number(m.quota_pct) <= 0);
  const pinnedSum = Math.round(pinnedMembers.reduce((s, m) => s + (Number(m.quota_pct) || 0), 0) * 10) / 10;
  const remPct = Math.round(Math.max(0, 100 - pinnedSum) * 10) / 10;
  const allocHint = document.getElementById('quotaAllocHint');
  if (allocHint) {
    allocHint.style.color = pinnedSum > 100 ? 'var(--warn)' : 'var(--muted)';
    if (!activeAdminMembers.length) {
      allocHint.textContent = '';
    } else if (pinnedSum <= 0) {
      const eq = Math.round((100 / activeAdminMembers.length) * 10) / 10;
      allocHint.textContent = lang === 'zh'
        ? '总额 100% · 自动均分 (' + eq + '%/人)'
        : '100% total · auto-equal (' + eq + '% each)';
    } else if (pinnedSum > 100) {
      allocHint.textContent = lang === 'zh'
        ? '已指定 ' + pinnedSum + '%（超 100%，自动按比例归一化至 100%）'
        : pinnedSum + '% pinned (>100%, auto-normalized to 100%)';
    } else if (autoMembers.length > 0) {
      const autoEach = Math.round((remPct / autoMembers.length) * 10) / 10;
      allocHint.textContent = lang === 'zh'
        ? '已指定 ' + pinnedSum + '%，其余 ' + autoMembers.length + ' 人自动继承剩余 ' + remPct + '% (' + autoEach + '%/人)'
        : pinnedSum + '% pinned; ' + autoMembers.length + ' unassigned auto-inherit ' + remPct + '% (' + autoEach + '% each)';
    } else {
      allocHint.textContent = lang === 'zh'
        ? '已手动分配 ' + pinnedSum + '% / 100%'
        : pinnedSum + '% / 100% pinned';
    }
  }
  const createBtn = document.getElementById('createMemberBtn');
  if (createBtn) {
    const isFull = adminMembersCache.length >= maxMembers;
    createBtn.dataset.seatFull = isFull ? '1' : '0';
    createBtn.disabled = isFull;
  }
  const hasManager = adminMembersCache.some((m) => m.role === 'manager');
  const newRoleSel = document.getElementById('newMemberRole');
  if (newRoleSel && !hasManager) newRoleSel.value = 'manager';
  else if (newRoleSel) newRoleSel.value = 'member';

  const list = document.getElementById('adminMemberList');
  if (!adminMembersCache.length) {
    list.innerHTML = '<div style="color:var(--muted);font-size:12px">' + (lang === 'zh' ? '暂无家庭成员' : 'No family members yet') + '</div>';
  } else {
    list.innerHTML = adminMembersCache.map((m) => {
      const paused = !m.active;
      const isMgr = m.role === 'manager';
      const effPct = m.effective_quota_pct ?? (m.quota_pct ?? 0);
      const qHint = m.active
        ? (lang === 'zh'
            ? '份额 ' + effPct + '%' + (m.is_auto_quota ? ' (均分)' : ' (指定)')
            : 'Quota ' + effPct + '%' + (m.is_auto_quota ? ' (eq)' : ' (pin)'))
        : '';
      const adminEmail = m.email_address || m.email_hint || '';
      const emailInfo = adminEmail ? ' · ' + adminEmail : '';
      const cliVer = m.last_client_version ? String(m.last_client_version) : '';
      const verTag = cliVer
        ? ' ' + renderClientVersionTag(m.last_client_kind, cliVer, adminServerVersion)
        : '';
      const acctAdminTag = m.account_status === 'verified'
        ? ' <span class="ntag ntag-good">' + esc(t('acctVerified')) + '</span>'
        : m.account_status === 'mismatch'
          ? ' <span class="ntag ntag-warn">' + esc(t('acctMismatch')) + '</span>'
          : m.account_status === 'unknown'
            ? ' <span class="ntag ntag-gray">' + esc(t('acctPending')) + '</span>'
            : '';
      const editEmailPh = adminEmail
        ? (lang === 'zh'
            ? '已绑 ' + adminEmail + '（填新邮箱更换，填 - 解绑，留空不变）'
            : 'Bound ' + adminEmail + ' (new email to replace, "-" to unbind)')
        : (lang === 'zh' ? '如：alice@gmail.com（默认看板展示，可设遮挡）' : 'e.g. alice@gmail.com');
      const devs = Array.isArray(m.devices) ? m.devices : [];
      const distinctIps = new Set(devs.map((dv) => dv.lastIp).filter((ip) => ip && ip !== 'local'));
      const multiDevTag = devs.length >= 2
        ? ' <span class="ntag ' + (distinctIps.size >= 2 ? 'ntag-warn' : 'ntag-gray') + '">' + devs.length + (lang === 'zh' ? ' 台设备' : ' dev') + (distinctIps.size >= 2 ? (lang === 'zh' ? ' · 多IP' : ' · multi-IP') : '') + '</span>'
        : '';
      const devListHtml = devs.length
        ? '<div class="admin-dev-list">' + devs.map((dv) => {
            const shortId = '#' + String(dv.deviceId || '').slice(-4);
            const plat = dv.platform || (dv.clientKind === 'extension' ? 'IDE' : 'CLI');
            const ver = dv.clientVersion ? ' v' + dv.clientVersion : '';
            const geo = dv.lastCountry ? (dv.lastCity ? dv.lastCountry + ' · ' + dv.lastCity : dv.lastCountry) : '';
            const ipTxt = dv.lastIp || '—';
            return '<div class="admin-dev-row mono">' +
              '<span style="min-width:0;word-break:break-word">' +
                '<span style="color:var(--muted)">' + esc(shortId) + '</span> · ' +
                esc(plat + ver) + ' · ' +
                '<span class="admin-dev-ip">' + esc(ipTxt) + '</span>' +
                (geo ? ' <span style="color:var(--muted)">(' + esc(geo) + ')</span>' : '') +
              '</span>' +
              '<span style="color:var(--muted);flex-shrink:0;margin-left:auto">' + esc(fmtAgo(dv.lastSeenAt)) + '</span>' +
            '</div>';
          }).join('') + '</div>'
        : '';

      return '<div class="member-admin-card" data-mid="' + esc(m.id) + '">' +
        '<div class="member-admin-row">' +
          '<div class="member-admin-info">' +
            '<div class="member-admin-name-row">' +
              '<span class="dot" style="background:' + esc(m.color) + '"></span>' +
              '<strong style="font-weight:600">' + esc(m.name) + '</strong>' +
              (isMgr ? '<span class="ntag ntag-gray">' + esc(t('roleManagerShort')) + '</span>' : '') +
              acctAdminTag +
              verTag +
              multiDevTag +
              (paused ? '<span class="ntag ntag-warn">' + esc(t('pausedTag')) + '</span>' : '') +
            '</div>' +
            '<div class="member-admin-meta mono">' + esc(fmtAgo(m.last_seen_at)) + (qHint ? ' · ' + esc(qHint) : '') + esc(emailInfo) + '</div>' +
          '</div>' +
          '<div class="member-admin-actions">' +
            '<button class="btn btn-sm" data-act="edit" data-id="' + esc(m.id) + '">' + esc(t('edit')) + '</button>' +
            '<button class="btn btn-sm" data-act="toggle" data-id="' + esc(m.id) + '" data-active="' + (m.active ? '1' : '0') + '">' + esc(paused ? t('resume') : t('pause')) + '</button>' +
            '<button class="btn btn-sm" data-act="rotate" data-id="' + esc(m.id) + '">' + esc(t('rotate')) + '</button>' +
            '<button class="btn btn-sm btn-danger" data-act="delete" data-id="' + esc(m.id) + '">' + esc(t('del')) + '</button>' +
          '</div>' +
        '</div>' +
        devListHtml +
        '<div class="member-edit-form" id="edit-form-' + esc(m.id) + '">' +
          '<div class="row-2">' +
            '<div class="field"><label>' + esc(t('name')) + '</label><input data-f="name" value="' + esc(m.name) + '" /></div>' +
            '<div class="field"><label>' + esc(t('roleLbl')) + '</label><select data-f="role"><option value="member"' + (!isMgr ? ' selected' : '') + '>' + esc(t('roleMember')) + '</option><option value="manager"' + (isMgr ? ' selected' : '') + '>' + esc(t('roleManager')) + '</option></select></div>' +
          '</div>' +
          '<div class="row-2">' +
            '<div class="field"><label>' + esc(t('quotaPctLbl')) + '</label><input data-f="quotaPct" class="mono" type="number" min="1" max="100" step="0.5" placeholder="' + esc(lang === 'zh' ? '留空 = 自动均分剩余份额' : 'Blank = auto-equal split') + '" value="' + (m.quota_pct ?? '') + '" /></div>' +
            '<div class="field"><label>' + esc(t('color')) + '</label><input data-f="color" type="color" value="' + esc(m.color || '#f54e00') + '" style="height:34px;padding:3px" /></div>' +
          '</div>' +
          '<div class="field"><label>' + esc(t('emailLbl')) + '</label><input data-f="email" class="mono" autocomplete="off" placeholder="' + esc(editEmailPh) + '" value="" /></div>' +
          '<div style="display:flex;gap:6px;align-items:center">' +
            '<button class="btn btn-sm btn-primary" data-act="save-edit" data-id="' + esc(m.id) + '">' + esc(t('saveMember')) + '</button>' +
            '<button class="btn btn-sm" data-act="cancel-edit" data-id="' + esc(m.id) + '">' + esc(t('cancel')) + '</button>' +
            '<span data-edit-err="' + esc(m.id) + '" style="font-size:11.5px;color:var(--danger)"></span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  // Master Subscription Quota panel
  const mq = data.masterSubscriptionQuota || null;
  const mqView = document.getElementById('adminMasterQuotaView');
  const clearMqBtn = document.getElementById('clearMasterQuotaBtn');
  if (clearMqBtn) clearMqBtn.style.display = mq && mq.configured ? 'inline-flex' : 'none';
  if (mqView) {
    if (!mq || !mq.configured) {
      mqView.innerHTML =
        '<div style="padding:12px;border-radius:var(--r-md);background:var(--canvas-soft);border:1px dashed var(--hairline-strong);font-size:12px;color:var(--muted);margin-bottom:12px">' +
          (lang === 'zh'
            ? '尚未收到订阅额度快照。主号或任一已核验成员同步一次后会自动显示，或运行下方命令立即刷新。'
            : 'No subscription quota synced yet. It appears automatically after any verified member syncs, or run the command below to refresh now.') +
        '</div>';
    } else {
      const g = mq.gemini || {};
      const tp = mq.thirdParty || {};
      const gaugeCard = (title, pct, resetAt, resetMs) => {
        const hasVal = pct !== null && pct !== undefined;
        const cls = mqHealthCls(pct);
        const cd = fmtResetCountdown(resetMs);
        const resetTxt = cd
          ? (lang === 'zh' ? cd + ' 后重置' : 'resets in ' + cd)
          : (hasVal ? (lang === 'zh' ? '满额待触发' : 'Full / ready') : '—');
        const tip = resetAt ? new Date(resetAt).toLocaleString() : '';
        return '<div class="mq-gauge-card" title="' + esc(tip) + '">' +
          '<div class="mq-gauge-head"><span>' + esc(title) + '</span><span class="mono">' + esc(resetTxt) + '</span></div>' +
          '<div class="mq-gauge-val mono ' + cls + '">' + (hasVal ? esc(pct + '%') : '—') + '</div>' +
          '<div class="mq-track" style="height:5px"><div class="mq-fill ' + cls + '" style="width:' + (hasVal ? Math.max(0, Math.min(100, Number(pct))) : 0) + '%"></div></div>' +
        '</div>';
      };
      const contribNames = Array.isArray(mq.contributors) ? mq.contributors.map((c) => c.name).filter(Boolean) : [];
      const contribTag =
        mq.syncMode === 'collaborative' && contribNames.length
          ? '<span class="ntag ntag-good">' + esc((lang === 'zh' ? '成员协同：' : 'Via members: ') + contribNames.join(' / ')) + '</span>'
          : mq.syncMode === 'reconciled' && contribNames.length > 1
            ? '<span class="ntag ntag-good">' + esc((lang === 'zh' ? '多源综合校准：' : 'Reconciled: ') + contribNames.join(' + ')) + '</span>'
            : '';
      mqView.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px;flex-wrap:wrap">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            (mq.planTier ? '<span class="mq-tier-pill">' + esc(mq.planTier) + '</span>' : '') +
            (mq.accountLabel ? '<span class="mono" style="color:var(--ink);font-weight:500">' + esc(mq.accountLabel) + '</span>' : '') +
            contribTag +
          '</div>' +
          '<span class="mono" style="font-size:11px;color:' + (mq.stale ? 'var(--warn)' : 'var(--muted)') + '">' +
            esc((mq.source || 'sync') + ' · ' + fmtAgo(mq.observedAt || mq.updatedAt)) +
          '</span>' +
        '</div>' +
        '<div class="mq-admin-grid">' +
          gaugeCard('Gemini · 5h', g.fiveHourPct, g.fiveHourResetAt, g.fiveHourResetInMs) +
          gaugeCard(lang === 'zh' ? 'Gemini · 每周' : 'Gemini · Weekly', g.weeklyPct, g.weeklyResetAt, g.weeklyResetInMs) +
          gaugeCard('Claude · 5h', tp.fiveHourPct, tp.fiveHourResetAt, tp.fiveHourResetInMs) +
          gaugeCard(lang === 'zh' ? 'Claude · 每周' : 'Claude · Weekly', tp.weeklyPct, tp.weeklyResetAt, tp.weeklyResetInMs) +
        '</div>';
    }
  }
  syncCustomSelects(document.getElementById('adminOverlay') || document);

  // Live attribution & sync health diagnostics (pinpoints suspects directly inside Audit tab)
  const diagEl = document.getElementById('adminAuditDiag');
  const diag = data.auditDiagnostics || null;
  if (diagEl) {
    if (!diag || (!diag.pools?.length && !diag.members?.length)) {
      diagEl.innerHTML = '';
    } else {
      const headStatus = diag.hasGapWarning
        ? '<span class="ntag ntag-over">' + esc(lang === 'zh' ? '存在未归因缺口' : 'Unattributed gap') + '</span>'
        : diag.suspectCount > 0
          ? '<span class="ntag ntag-warn">' + esc(lang === 'zh' ? diag.suspectCount + ' 人需留意' : diag.suspectCount + ' to watch') + '</span>'
          : '<span class="ntag ntag-good">' + esc(lang === 'zh' ? '全员同步健康' : 'All healthy') + '</span>';
      const poolHtml = (diag.pools || []).length
        ? '<div class="audit-pool-row">' + diag.pools.map((p) => {
            const lbl = lang === 'zh' ? p.labelZh : p.labelEn;
            const txt = lang === 'zh'
              ? lbl + ' 已用 ' + p.consumedPct + '% · 全组已报 $' + Number(p.reportedUsd || 0).toFixed(2) + (p.gapWarning ? '（缺口异常）' : '')
              : lbl + ' used ' + p.consumedPct + '% · reported $' + Number(p.reportedUsd || 0).toFixed(2) + (p.gapWarning ? ' (gap!)' : '');
            return '<span class="audit-pool-chip mono' + (p.gapWarning ? ' is-gap' : '') + '">' + esc(txt) + '</span>';
          }).join('') + '</div>'
        : '';
      const dropCorr = diag.dropCorrelation || null;
      const corrHtml = dropCorr && dropCorr.totalSnapshots > 0
        ? '<div class="audit-pool-row" style="margin-top:4px">' +
            '<span class="audit-pool-chip mono' + (dropCorr.totalSnapshots >= 2 ? ' is-gap' : '') + '">' +
              esc(lang === 'zh'
                ? '近 ' + dropCorr.windowDays + ' 天跨时段掉额交集：累计 ' + dropCorr.totalSnapshots + ' 次未归因掉额快照'
                : dropCorr.windowDays + 'd drop correlation: ' + dropCorr.totalSnapshots + ' unattributed drop snapshot(s)') +
            '</span>' +
          '</div>'
        : '';
      const memHtml = (diag.members || []).length
        ? '<div class="audit-member-grid">' + diag.members.map((m) => {
            const isSuspect = m.riskScore > 0;
            const badgeCls = m.status === 'alert' ? 'ntag-over' : isSuspect ? 'ntag-warn' : 'ntag-good';
            const badgeTxt = lang === 'zh' ? m.statusLabelZh : m.statusLabelEn;
            const reasonTxt = lang === 'zh' ? m.reasonZh : m.reasonEn;
            const metaTxt = (m.clientVersion ? 'v' + m.clientVersion + ' · ' : '') + (m.lastSeenAt ? fmtAgo(m.lastSeenAt) : (lang === 'zh' ? '从未同步' : 'never'));
            const corrPill = (Number(m.dropTotal) > 0 && Number(m.dropHits) > 0)
              ? '<span class="ntag ' + (m.dropCorrelationPct >= 60 && m.dropHits >= 2 ? 'ntag-over' : 'ntag-warn') + ' mono" title="' +
                  esc(lang === 'zh'
                    ? '近14天未归因掉额期间：切号 ' + (m.dropBreakdown?.mismatch || 0) + ' · 0上报 ' + (m.dropBreakdown?.ghost || 0) + ' · 离线 ' + (m.dropBreakdown?.offline || 0)
                    : 'During 14d drops: mismatch ' + (m.dropBreakdown?.mismatch || 0) + ', ghost ' + (m.dropBreakdown?.ghost || 0) + ', offline ' + (m.dropBreakdown?.offline || 0)) +
                '">' + esc((lang === 'zh' ? '掉额重合 ' : 'Overlap ') + m.dropHits + '/' + m.dropTotal + ' (' + m.dropCorrelationPct + '%)') + '</span>'
              : '';
            return '<div class="audit-member-row' + (isSuspect ? ' is-suspect' : '') + '">' +
              '<div style="min-width:0;flex:1">' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<strong style="color:var(--ink)">' + esc(m.name) + '</strong>' +
                  '<span class="ntag ' + badgeCls + '">' + esc(badgeTxt) + '</span>' +
                  corrPill +
                  '<span class="mono" style="font-size:10.5px;color:var(--muted)">' + esc(metaTxt) + '</span>' +
                '</div>' +
                '<div style="font-size:11px;color:var(--body);margin-top:2px">' + esc(reasonTxt) + '</div>' +
              '</div>' +
              '<div class="mono" style="font-weight:600;color:var(--ink);flex-shrink:0">$' + Number(m.cycleUsd || 0).toFixed(2) + '</div>' +
            '</div>';
          }).join('') + '</div>'
        : '';
      diagEl.innerHTML =
        '<div class="audit-diag-box">' +
          '<div class="audit-diag-head">' +
            '<span>' + esc(lang === 'zh' ? '实时对账与责任人排查（本轮周周期）' : 'Live Attribution & Member Sync Health (Current Cycle)') + '</span>' +
            headStatus +
          '</div>' +
          poolHtml +
          corrHtml +
          memHtml +
        '</div>';
    }
  }

  // Integrity events
  const intEvents = data.integrityEvents || [];
  const intEl = document.getElementById('adminIntegrityList');
  if (!intEvents.length) {
    intEl.innerHTML = '<div style="font-size:12px;color:var(--good)">' + (lang === 'zh' ? '暂无风险异常记录，用量防篡改保护运行正常。' : 'No risk anomalies detected. Usage tamper protection is active.') + '</div>';
  } else {
    intEl.innerHTML = intEvents.slice(0, 15).map((ev) => {
      const desc = describeIntegrityEvent(ev);
      return '<div class="log-row"><div style="min-width:0;flex:1"><span class="ntag ' + (ev.severity === 'high' ? 'ntag-over' : 'ntag-warn') + '" title="' + esc(ev.kind) + '">' + esc(desc.tag) + '</span> ' + esc(desc.summary) +
        (desc.explain ? '<div style="font-size:11px;color:var(--body);margin-top:3px;line-height:1.45">' + esc(desc.explain) + '</div>' : '') +
        '<div style="font-size:11px;color:var(--muted);margin-top:3px" class="mono">' + esc(new Date(ev.detected_at).toLocaleString()) + '</div></div>' +
        '<button class="btn btn-sm btn-danger" style="width:27px;padding:0;flex-shrink:0" data-del-int="' + esc(ev.id) + '" aria-label="Delete">✕</button></div>';
    }).join('');
  }

  // Alert log
  const alerts = data.alerts || [];
  const alertEl = document.getElementById('adminAlertsList');
  if (!alerts.length) {
    alertEl.innerHTML = '<div style="font-size:12px;color:var(--muted)">' + (lang === 'zh' ? '暂无通知记录' : 'No alerts sent yet') + '</div>';
  } else {
    alertEl.innerHTML = alerts.slice(0, 12).map((a) =>
      '<div class="log-row"><div><div style="font-weight:500">' + esc(a.summary) + '</div><div style="font-size:11px;color:var(--muted);margin-top:2px" class="mono">' + esc(a.kind) + ' · ' + esc(new Date(a.sent_at).toLocaleString()) + '</div></div></div>'
    ).join('');
  }
}

// Color preset dots for new member
function syncColorPresetRing(hex) {
  const norm = String(hex || '').toLowerCase();
  document.querySelectorAll('#colorPresets button[data-pick-color]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-pick-color').toLowerCase() === norm);
  });
}
document.getElementById('colorPresets').addEventListener('click', (e) => {
  const dot = e.target.closest('button[data-pick-color]');
  if (!dot) return;
  const c = dot.getAttribute('data-pick-color');
  document.getElementById('newMemberColor').value = c;
  syncColorPresetRing(c);
});
document.getElementById('newMemberColor').addEventListener('input', (e) => {
  syncColorPresetRing(e.target.value);
});

// Settings modal sidebar switching
function activateAdminTab(tab) {
  currentAdminTab = tab;
  document.querySelectorAll('#adminTabs button').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-' + tab));
  updateAdminHeaderTitle();
}
document.getElementById('adminTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  if (!hasAdminAuth()) return;
  activateAdminTab(btn.getAttribute('data-tab'));
});

document.getElementById('masterQuotaBtn')?.addEventListener('click', () => {
  pendingAdminTab = 'master';
  document.getElementById('adminBtn').click();
  if (hasAdminAuth()) activateAdminTab('master');
});

function toggleMemberExpand(id) {
  expandedMemberId = expandedMemberId === id ? null : id;
  if (!expandedMemberId) {
    focusedMemberDetail = null;
  }
  if (lastBoardData) {
    renderMemberRows(lastBoardData);
    if (expandedMemberId) {
      loadMemberDetail(expandedMemberId);
    } else {
      renderActivityChart(lastBoardData);
      renderModelBreakdown(lastBoardData);
    }
  } else {
    fetchBoard();
  }
}

document.getElementById('telemetryFocusChip')?.addEventListener('click', () => {
  expandedMemberId = null;
  focusedMemberDetail = null;
  if (lastBoardData) {
    renderMemberRows(lastBoardData);
    renderActivityChart(lastBoardData);
    renderModelBreakdown(lastBoardData);
  }
});

document.getElementById('shareLegend')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-quick-period]');
  if (!btn) return;
  const nextP = btn.getAttribute('data-quick-period') || 'yesterday';
  period = nextP;
  customFrom = '';
  customTo = '';
  if (!chartModeManual) {
    chartMode = (period === 'today' || period === 'yesterday') ? 'hourly' : 'daily';
  }
  updateRangeTriggerLabel(null);
  fetchBoard({ triggerBtn: document.getElementById('rangeTrigger') });
});

function renderPricingEditor() {
  const listEl = document.getElementById('pricingEditorList');
  if (!listEl) return;
  const q = (document.getElementById('pricingSearchInput')?.value || '').trim().toLowerCase();
  const rows = (adminPricingTable || []).filter((r) => !q || r.id.includes(q) || String(r.label || '').toLowerCase().includes(q));
  if (!rows.length) {
    listEl.innerHTML = '<div style="font-size:11.5px;color:var(--muted);padding:6px 2px">' + (lang === 'zh' ? '无匹配模型' : 'No matching models') + '</div>';
    return;
  }
  listEl.innerHTML = rows.slice(0, 60).map((r) => {
    const badgeCls = r.isCustom ? 'ntag-warn' : r.source === 'builtin' ? 'ntag-gray' : 'ntag-good';
    const badgeTxt = r.isCustom ? (lang === 'zh' ? '自定义' : 'custom') : r.source;
    const isEditing = editingPriceId === r.id;
    const editForm = isEditing
      ? '<div class="pricing-edit-inline" data-edit-row="' + esc(r.id) + '">' +
          '<input type="number" step="0.01" min="0.001" data-pf="input" value="' + esc(r.input) + '" placeholder="In $/1M" title="Input $/1M" />' +
          '<input type="number" step="0.01" min="0.001" data-pf="output" value="' + esc(r.output) + '" placeholder="Out $/1M" title="Output $/1M" />' +
          '<input type="number" step="0.001" min="0" data-pf="cacheRead" value="' + esc(r.cacheRead) + '" placeholder="Cache $/1M" title="Cache Read $/1M" />' +
          '<button type="button" class="btn btn-sm btn-primary" data-pact="save" data-pid="' + esc(r.id) + '">' + esc(t('saveMember')) + '</button>' +
        '</div>'
      : '';
    return '<div class="pricing-item" style="flex-direction:column;align-items:stretch">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px 8px;flex-wrap:wrap">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;flex:1 1 200px;line-height:1.35">' +
          '<strong style="font-weight:500;word-break:break-word">' + esc(r.label) + '</strong>' +
          '<span class="ntag ' + badgeCls + '">' + esc(badgeTxt) + '</span>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0;margin-left:auto">' +
          '<span class="mono" style="color:var(--body)">' + esc(fmtRateShort(r)) + '</span>' +
          '<button type="button" class="btn btn-sm" data-pact="edit" data-pid="' + esc(r.id) + '">' + esc(isEditing ? t('cancel') : (lang === 'zh' ? '改价' : 'Edit')) + '</button>' +
          (r.isCustom ? '<button type="button" class="btn btn-sm btn-danger" data-pact="reset" data-pid="' + esc(r.id) + '">' + (lang === 'zh' ? '恢复' : 'Reset') + '</button>' : '') +
        '</div>' +
      '</div>' +
      editForm +
    '</div>';
  }).join('');
}

document.getElementById('togglePricingEditorBtn')?.addEventListener('click', () => {
  const box = document.getElementById('pricingEditorBox');
  if (!box) return;
  box.classList.toggle('open');
  if (box.classList.contains('open')) renderPricingEditor();
});
document.getElementById('pricingSearchInput')?.addEventListener('input', () => renderPricingEditor());
document.getElementById('pricingEditorList')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-pact]');
  if (!btn) return;
  const act = btn.getAttribute('data-pact');
  const pid = btn.getAttribute('data-pid');
  if (!pid) return;
  if (act === 'edit') {
    editingPriceId = editingPriceId === pid ? '' : pid;
    renderPricingEditor();
    return;
  }
  if (act === 'save') {
    const row = document.querySelector('[data-edit-row="' + pid + '"]');
    if (!row) return;
    const inp = Number(row.querySelector('[data-pf="input"]').value);
    const out = Number(row.querySelector('[data-pf="output"]').value);
    const cr = Number(row.querySelector('[data-pf="cacheRead"]').value);
    if (!Number.isFinite(inp) || inp <= 0 || !Number.isFinite(out) || out <= 0 || !Number.isFinite(cr) || cr < 0) {
      showToast(lang === 'zh' ? '请输入有效的正数单价' : 'Invalid rate values', 'err');
      return;
    }
    const existingEntry = (adminPricingTable || []).find((x) => x.id === pid);
    const nextCustom = { ...(adminCustomPricing || {}), [pid]: { label: existingEntry?.label || pid, input: inp, output: out, cacheRead: cr, cacheWrite: inp } };
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ customPricing: nextCustom }) });
      editingPriceId = '';
      showToast(lang === 'zh' ? '已保存自定义单价并重算看板' : 'Custom rate saved');
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
    return;
  }
  if (act === 'reset') {
    const nextCustom = { ...(adminCustomPricing || {}) };
    delete nextCustom[pid];
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ customPricing: Object.keys(nextCustom).length ? nextCustom : null }) });
      showToast(lang === 'zh' ? '已恢复为在线缓存单价' : 'Restored default rate');
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
  }
});

document.getElementById('shareRibbon').addEventListener('click', (e) => {
  const seg = e.target.closest('.ribbon-seg');
  if (!seg) return;
  const id = seg.getAttribute('data-jump-member');
  if (!id) return;
  toggleMemberExpand(id);
});

document.getElementById('memberRows').addEventListener('click', (e) => {
  const row = e.target.closest('tr.member-row');
  if (!row) return;
  const id = row.getAttribute('data-member-id');
  if (!id) return;
  toggleMemberExpand(id);
});

document.getElementById('adminMemberList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const act = btn.getAttribute('data-act');
  const id = btn.getAttribute('data-id');
  if (!id) return;

  if (act === 'edit') {
    document.getElementById('edit-form-' + id)?.classList.toggle('open');
    return;
  }
  if (act === 'cancel-edit') {
    document.getElementById('edit-form-' + id)?.classList.remove('open');
    return;
  }
  if (act === 'save-edit') {
    const form = document.getElementById('edit-form-' + id);
    if (!form) return;
    const errSpan = form.querySelector('[data-edit-err="' + id + '"]');
    if (errSpan) errSpan.textContent = '';
    const val = (f) => form.querySelector('[data-f="' + f + '"]').value;
    const numOrNull = (f) => { const v = val(f).trim(); return v === '' ? null : Number(v); };
    const emailInput = val('email').trim();
    const patchBody = {
      name: val('name').trim(),
      role: val('role'),
      color: val('color'),
      quotaPct: numOrNull('quotaPct'),
    };
    if (emailInput !== '') patchBody.email = emailInput;
    await withBtnLoading(btn, async () => {
      try {
        await adminReq('/api/admin/members/' + encodeURIComponent(id), {
          method: 'PATCH',
          body: JSON.stringify(patchBody),
        });
        showToast(lang === 'zh' ? '已保存成员设置' : 'Member updated');
        await loadAdmin();
        await fetchBoard({ silent: true });
      } catch (err) {
        if (errSpan) errSpan.textContent = err.message;
      }
    });
    return;
  }
  if (act === 'toggle') {
    const isActive = btn.getAttribute('data-active') === '1';
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/members/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify({ active: !isActive }),
      });
      showToast(lang === 'zh' ? (isActive ? '已停用成员' : '已恢复成员') : (isActive ? 'Member paused' : 'Member resumed'));
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
    return;
  }
  if (act === 'rotate') {
    await withBtnLoading(btn, async () => {
      const res = await adminReq('/api/admin/members/' + encodeURIComponent(id) + '/rotate', { method: 'POST' });
      showInvite(res.inviteUri, res.member.name);
      document.getElementById('newInviteOut')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      showToast(lang === 'zh' ? '已重置专属接入命令，请复制发给成员' : 'Invite rotated');
    });
    return;
  }
  if (act === 'delete') {
    const ok = await showConfirmDialog({
      title: lang === 'zh' ? '移除家庭成员' : 'Remove family member',
      message: lang === 'zh' ? '确认移除该成员并清空其统计数据？移除后其登录会话将立即失效。' : 'Remove this member and clear their usage records? Their web session will be revoked immediately.',
      confirmText: lang === 'zh' ? '确认移除' : 'Remove',
    });
    if (!ok) return;
    await withBtnLoading(btn, async () => {
      await adminReq('/api/admin/members/' + encodeURIComponent(id), { method: 'DELETE' });
      if (expandedMemberId === id) expandedMemberId = null;
      await loadAdmin();
      await fetchBoard({ silent: true });
    });
  }
});

document.getElementById('copyMasterCmdBtn')?.addEventListener('click', async () => {
  const txt = document.getElementById('masterCliCmd')?.textContent?.trim() || 'agy-family sync --refresh-quota';
  try {
    await copyText(txt);
    showToast(lang === 'zh' ? '已复制立即同步命令，在终端粘贴执行即可刷新' : 'Sync command copied');
  } catch {}
});

document.getElementById('clearMasterQuotaBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('clearMasterQuotaBtn');
  const ok = await showConfirmDialog({
    title: lang === 'zh' ? '清除订阅额度记录' : 'Clear subscription quota',
    message: lang === 'zh' ? '确认清除已同步的家庭组主号及协同订阅额度快照？清除后将在下一次对话重新捕获。' : 'Clear synced subscription quota snapshots? They will be re-captured on the next turn.',
    confirmText: lang === 'zh' ? '确认清除' : 'Clear',
  });
  if (!ok) return;
  await withBtnLoading(btn, async () => {
    await adminReq('/api/admin/master-quota', { method: 'DELETE' });
    showToast(lang === 'zh' ? '已清除主号订阅额度记录' : 'Cleared');
    await loadAdmin();
    await fetchBoard({ silent: true });
  });
});

document.getElementById('adminIntegrityList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-del-int]');
  if (!btn) return;
  const id = btn.getAttribute('data-del-int');
  await withBtnLoading(btn, async () => {
    await adminReq('/api/admin/integrity/' + encodeURIComponent(id), { method: 'DELETE' });
    await loadAdmin();
    await fetchBoard({ silent: true });
  });
});

document.getElementById('clearIntegrityBtn').addEventListener('click', async () => {
  const btn = document.getElementById('clearIntegrityBtn');
  const ok = await showConfirmDialog({
    title: lang === 'zh' ? '清空防篡改审计记录' : 'Clear integrity audit log',
    message: lang === 'zh' ? '确认清空全部防篡改审计与离线巡检历史记录？此操作不可撤销。' : 'Clear all integrity audit events? This cannot be undone.',
    confirmText: lang === 'zh' ? '确认清空' : 'Clear all',
  });
  if (!ok) return;
  await withBtnLoading(btn, async () => {
    await adminReq('/api/admin/integrity/clear', { method: 'POST' });
    await loadAdmin();
    await fetchBoard({ silent: true });
  });
});

document.getElementById('checkOfflineBtn').addEventListener('click', async () => {
  const btn = document.getElementById('checkOfflineBtn');
  await withBtnLoading(btn, async () => {
    const res = await adminReq('/api/admin/check-offline', { method: 'POST' });
    const msg = document.getElementById('offlineCheckMsg');
    if (!res.offlineCount) {
      msg.style.color = 'var(--good)';
      msg.textContent = lang === 'zh' ? '全员在线（均在 ' + res.thresholdHours + 'h 阈值内）' : 'All members online within ' + res.thresholdHours + 'h';
    } else {
      msg.style.color = 'var(--warn)';
      const names = (res.offlineMembers || []).map((m) => m.name + '(' + m.offlineHours + 'h)').join('、');
      msg.textContent = lang === 'zh'
        ? '发现 ' + res.offlineCount + ' 人离线：' + names + (res.alertedMembers?.length ? '（已发送提醒）' : '（今日已提醒过）')
        : res.offlineCount + ' offline: ' + names;
    }
    await loadAdmin();
  });
});

// --- Unified Custom Select Popover & Confirm Dialog Engine ---
let activeCustomSelect = null;
let activeCustomBtn = null;
let activeCustomFocusIdx = -1;
let confirmResolver = null;

function resolveConfirmDialog(val) {
  const ov = document.getElementById('confirmOverlay');
  if (ov) ov.classList.remove('open');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(Boolean(val));
  }
}

function showConfirmDialog(opts) {
  const ov = document.getElementById('confirmOverlay');
  if (!ov) return Promise.resolve(false);
  closeCustomSelect();
  const titleEl = document.getElementById('confirmTitle');
  const msgEl = document.getElementById('confirmMsg');
  const okBtn = document.getElementById('confirmOkBtn');
  const cancelBtn = document.getElementById('confirmCancelBtn');
  if (titleEl) titleEl.textContent = (opts && opts.title) || (lang === 'zh' ? '确认操作' : 'Confirm action');
  if (msgEl) msgEl.textContent = (opts && opts.message) || '';
  if (okBtn) okBtn.textContent = (opts && opts.confirmText) || (lang === 'zh' ? '确认' : 'Confirm');
  if (cancelBtn) cancelBtn.textContent = (opts && opts.cancelText) || (lang === 'zh' ? '取消' : 'Cancel');
  ov.classList.add('open');
  setTimeout(() => okBtn?.focus(), 20);
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

document.getElementById('confirmCancelBtn')?.addEventListener('click', () => resolveConfirmDialog(false));
document.getElementById('confirmOkBtn')?.addEventListener('click', () => resolveConfirmDialog(true));
document.getElementById('confirmOverlay')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) resolveConfirmDialog(false);
});

function closeCustomSelect(returnFocus) {
  const menu = document.getElementById('agfSelectMenu');
  if (menu) {
    menu.classList.remove('open', 'is-compact');
    menu.setAttribute('aria-hidden', 'true');
    menu.innerHTML = '';
  }
  if (activeCustomBtn) {
    activeCustomBtn.classList.remove('open');
    activeCustomBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) activeCustomBtn.focus();
  }
  activeCustomSelect = null;
  activeCustomBtn = null;
  activeCustomFocusIdx = -1;
}

function updateCustomSelectTrigger(sel) {
  if (!sel || !sel._cselectBtn) return;
  const btn = sel._cselectBtn;
  const lbl = btn.querySelector('.cselect-label');
  const opt = sel.options[sel.selectedIndex] || sel.options[0];
  if (lbl) lbl.textContent = opt ? opt.textContent : '';
  if (sel.title) btn.title = sel.title;
  const ariaLbl = sel.getAttribute('aria-label');
  if (ariaLbl) btn.setAttribute('aria-label', ariaLbl);
}

function setMenuFocusIndex(idx) {
  const menu = document.getElementById('agfSelectMenu');
  if (!menu) return;
  const items = Array.from(menu.querySelectorAll('.cselect-opt'));
  if (!items.length) return;
  const clamped = ((idx % items.length) + items.length) % items.length;
  activeCustomFocusIdx = clamped;
  items.forEach((el, i) => el.classList.toggle('is-focused', i === clamped));
  items[clamped]?.scrollIntoView({ block: 'nearest' });
}

function openCustomSelect(sel, btn) {
  const menu = document.getElementById('agfSelectMenu');
  if (!menu || !sel || !btn) return;
  if (activeCustomSelect === sel && menu.classList.contains('open')) {
    closeCustomSelect(false);
    return;
  }
  if (typeof closeRangePopover === 'function') closeRangePopover();
  closeCustomSelect(false);

  const isCompact = sel.getAttribute('data-compact') === 'true';
  const checkSvg = '<svg class="cselect-check" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  menu.classList.toggle('is-compact', isCompact);
  const opts = Array.from(sel.options);
  menu.innerHTML = opts.map((o, idx) => {
    const selected = idx === sel.selectedIndex;
    return '<button type="button" class="cselect-opt' + (selected ? ' is-selected' : '') + '" role="option" aria-selected="' + (selected ? 'true' : 'false') + '" data-idx="' + idx + '">' +
      '<span class="cselect-opt-text">' + esc(o.textContent || '') + '</span>' + checkSvg +
    '</button>';
  }).join('');

  activeCustomSelect = sel;
  activeCustomBtn = btn;
  activeCustomFocusIdx = Math.max(0, sel.selectedIndex);
  btn.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  menu.setAttribute('aria-hidden', 'false');

  // Position menu cleanly within viewport, flipping upward if near bottom
  menu.style.visibility = 'hidden';
  menu.classList.add('open');
  const rect = btn.getBoundingClientRect();
  const minW = Math.max(Math.round(rect.width), isCompact ? 112 : 168);
  menu.style.minWidth = minW + 'px';
  menu.style.maxWidth = Math.max(minW, Math.min(440, window.innerWidth - 16)) + 'px';
  const mRect = menu.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 10;
  const spaceAbove = rect.top - 10;
  let top = rect.bottom + 5;
  if (spaceBelow < mRect.height && spaceAbove > spaceBelow) {
    top = Math.max(8, rect.top - mRect.height - 5);
  }
  let left = rect.left;
  if (left + mRect.width > window.innerWidth - 8) {
    left = Math.max(8, window.innerWidth - mRect.width - 8);
  }
  menu.style.top = Math.round(top) + 'px';
  menu.style.left = Math.round(left) + 'px';
  menu.style.visibility = '';
  setMenuFocusIndex(activeCustomFocusIdx);
}

function enhanceCustomSelect(sel) {
  if (!sel || sel.tagName !== 'SELECT') return;
  if (sel._cselectBtn && sel._cselectBtn.isConnected) {
    updateCustomSelectTrigger(sel);
    return;
  }
  const isCompact = sel.getAttribute('data-compact') === 'true';
  sel.classList.add('cselect-native');
  sel.setAttribute('tabindex', '-1');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cselect-trigger' + (isCompact ? ' is-compact' : '');
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const chevSize = isCompact ? 10 : 12;
  btn.innerHTML =
    '<span class="cselect-label"></span>' +
    '<svg class="cselect-chev" width="' + chevSize + '" height="' + chevSize + '" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
      '<path d="M4.2 6.2L8 10L11.8 6.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';
  sel.insertAdjacentElement('afterend', btn);
  sel._cselectBtn = btn;
  updateCustomSelectTrigger(sel);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openCustomSelect(sel, btn);
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (activeCustomSelect !== sel) {
        openCustomSelect(sel, btn);
      } else if (e.key === 'ArrowDown') {
        setMenuFocusIndex(activeCustomFocusIdx + 1);
      } else if (e.key === 'ArrowUp') {
        setMenuFocusIndex(activeCustomFocusIdx - 1);
      } else if (activeCustomFocusIdx >= 0) {
        const picked = sel.options[activeCustomFocusIdx];
        if (picked) {
          sel.value = picked.value;
          updateCustomSelectTrigger(sel);
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        closeCustomSelect(true);
      }
    }
  });
  sel.addEventListener('change', () => updateCustomSelectTrigger(sel));
}

function syncCustomSelects(root) {
  const scope = root || document;
  scope.querySelectorAll('select').forEach((s) => enhanceCustomSelect(s));
}

document.getElementById('agfSelectMenu')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const optBtn = e.target.closest('.cselect-opt');
  if (!optBtn || !activeCustomSelect) return;
  const idx = Number(optBtn.getAttribute('data-idx'));
  const opt = activeCustomSelect.options[idx];
  if (opt) {
    const changed = activeCustomSelect.value !== opt.value;
    activeCustomSelect.value = opt.value;
    updateCustomSelectTrigger(activeCustomSelect);
    if (changed) activeCustomSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
  closeCustomSelect(true);
});

window.addEventListener('resize', () => closeCustomSelect(false));
document.getElementById('adminContent')?.addEventListener('scroll', () => closeCustomSelect(false), { passive: true });

const ALLOWED_REFRESH_SECS = [0, 5, 10, 15, 30, 60, 300];
let autoRefreshSec = (() => {
  const raw = localStorage.getItem('agf_refresh_sec');
  if (raw === null || raw === '') return 30;
  const n = Number(raw);
  return ALLOWED_REFRESH_SECS.includes(n) ? n : 30;
})();
let autoRefreshTimer = null;
let lastBoardFetchedAt = 0;

function formatRefreshLabel(sec) {
  if (!sec) return lang === 'zh' ? '关闭' : 'Off';
  if (sec < 60) return sec + 's';
  return Math.round(sec / 60) + 'm';
}

function scheduleAutoRefresh(delayOverrideMs) {
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer);
    autoRefreshTimer = null;
  }
  const sel = document.getElementById('autoRefreshSelect');
  if (sel && String(sel.value) !== String(autoRefreshSec)) sel.value = String(autoRefreshSec);
  if (sel) updateCustomSelectTrigger(sel);
  const dot = document.getElementById('syncDot');
  if (dot) dot.classList.toggle('paused', autoRefreshSec <= 0);
  if (autoRefreshSec > 0 && !boardInFlight && !boardAuthGated) {
    const delay = typeof delayOverrideMs === 'number' && delayOverrideMs >= 0
      ? delayOverrideMs
      : autoRefreshSec * 1000;
    autoRefreshTimer = setTimeout(() => {
      autoRefreshTimer = null;
      if (document.hidden) {
        scheduleAutoRefresh();
        return;
      }
      fetchBoard({ silent: true }).catch(() => {});
    }, delay);
  }
}

function maybeWakeAutoRefresh() {
  if (document.hidden || autoRefreshSec <= 0 || boardInFlight || boardAuthGated) return;
  const elapsed = Date.now() - lastBoardFetchedAt;
  const intervalMs = autoRefreshSec * 1000;
  if (elapsed >= intervalMs) {
    fetchBoard({ silent: true }).catch(() => {});
  } else if (!autoRefreshTimer) {
    scheduleAutoRefresh(Math.max(300, intervalMs - elapsed));
  }
}

document.getElementById('autoRefreshSelect')?.addEventListener('change', (ev) => {
  const n = Number(ev.target.value);
  autoRefreshSec = ALLOWED_REFRESH_SECS.includes(n) ? n : 30;
  localStorage.setItem('agf_refresh_sec', String(autoRefreshSec));
  showToast(
    autoRefreshSec > 0
      ? (lang === 'zh' ? '已设为每 ' + formatRefreshLabel(autoRefreshSec) + ' 自动刷新' : 'Auto-refresh set to every ' + formatRefreshLabel(autoRefreshSec))
      : (lang === 'zh' ? '已关闭自动刷新' : 'Auto-refresh turned off'),
  );
  if (autoRefreshSec > 0 && !boardInFlight && !boardAuthGated) {
    const elapsed = Date.now() - lastBoardFetchedAt;
    const intervalMs = autoRefreshSec * 1000;
    if (elapsed >= intervalMs) {
      scheduleAutoRefresh();
      fetchBoard({ silent: true }).catch(() => {});
    } else {
      scheduleAutoRefresh(Math.max(300, intervalMs - elapsed));
    }
  } else {
    scheduleAutoRefresh();
  }
});

document.addEventListener('visibilitychange', maybeWakeAutoRefresh);
window.addEventListener('focus', maybeWakeAutoRefresh);

document.getElementById('refreshBtn')?.addEventListener('click', () => {
  fetchBoard();
});

function fmtShortDate(isoKey) {
  const parts = String(isoKey || '').split('-');
  if (parts.length !== 3) return String(isoKey || '');
  return parts[1] + '/' + parts[2];
}

function getTodayBoardKey() {
  const d = new Date(Date.now() + (Number(boardTzOffsetMin) || 0) * 60000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

function isoDateDiffDays(aKey, bKey) {
  const pa = String(aKey || '').split('-').map(Number);
  const pb = String(bKey || '').split('-').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return 1;
  const ta = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const tb = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round(Math.abs(tb - ta) / 86400000) + 1;
}

function updateRangeTriggerLabel(winObj) {
  const lblEl = document.getElementById('rangeLabel');
  const datesEl = document.getElementById('rangeDates');
  if (!lblEl || !datesEl) return;

  const wFrom = winObj?.fromDate || (period === 'custom' ? customFrom : '');
  const wTo = winObj?.toDate || (period === 'custom' ? (customTo || customFrom) : '');
  const presetLabels = {
    today: t('today'),
    yesterday: lang === 'zh' ? '昨日' : 'Yesterday',
    '7d': t('week'),
    cycle: t('cycle'),
    '30d': t('days30'),
  };

  if (period === 'custom' && wFrom) {
    const s = fmtShortDate(wFrom);
    const e = fmtShortDate(wTo || wFrom);
    const days = winObj?.days || isoDateDiffDays(wFrom, wTo || wFrom);
    lblEl.textContent = s === e ? s : s + ' – ' + e;
    datesEl.textContent = days === 1
      ? (lang === 'zh' ? '单日' : '1d')
      : (lang === 'zh' ? days + ' 天' : days + 'd');
  } else {
    lblEl.textContent = presetLabels[period] || t('today');
    if (wFrom) {
      const s = fmtShortDate(wFrom);
      const e = fmtShortDate(wTo || wFrom);
      datesEl.textContent = s === e ? s : s + '–' + e;
    } else {
      datesEl.textContent = '';
    }
  }

  document.querySelectorAll('#periodPresets button').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-p') === period);
  });
}

function renderRangeCalendar() {
  const titleEl = document.getElementById('calMonthTitle');
  const wkEl = document.getElementById('calWeekdays');
  const daysEl = document.getElementById('calDays');
  const sumEl = document.getElementById('calSummary');
  const applyBtn = document.getElementById('calApplyBtn');
  const nextBtn = document.getElementById('calNextBtn');
  if (!titleEl || !wkEl || !daysEl) return;

  const todayKey = getTodayBoardKey();
  const todayParts = todayKey.split('-').map(Number);
  const enMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  titleEl.textContent = lang === 'zh'
    ? calYear + '年 ' + String(calMonth + 1).padStart(2, '0') + '月'
    : enMonths[calMonth] + ' ' + calYear;

  if (nextBtn) {
    nextBtn.disabled = calYear > todayParts[0] || (calYear === todayParts[0] && calMonth >= todayParts[1] - 1);
  }

  const wds = lang === 'zh' ? ['一', '二', '三', '四', '五', '六', '日'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  wkEl.innerHTML = wds.map((w) => '<span>' + w + '</span>').join('');

  const firstDow = (new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate();

  let rangeA = draftFrom;
  let rangeB = draftTo || (draftFrom && hoverDay ? hoverDay : '');
  if (rangeA && rangeB && rangeA > rangeB) {
    const tmp = rangeA;
    rangeA = rangeB;
    rangeB = tmp;
  }

  const cells = [];
  for (let i = 0; i < 42; i++) {
    let y = calYear;
    let m = calMonth;
    let d = 1;
    let isOther = false;
    if (i < firstDow) {
      isOther = true;
      m -= 1;
      if (m < 0) { m = 11; y -= 1; }
      d = prevMonthDays - firstDow + i + 1;
    } else if (i >= firstDow + daysInMonth) {
      isOther = true;
      m += 1;
      if (m > 11) { m = 0; y += 1; }
      d = i - firstDow - daysInMonth + 1;
    } else {
      d = i - firstDow + 1;
    }
    const key = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const isFuture = key > todayKey;
    const isEdge = Boolean((rangeA && key === rangeA) || (rangeB && key === rangeB));
    const inRange = Boolean(rangeA && rangeB && key > rangeA && key < rangeB);
    const cls = ['cal-day'];
    if (isOther) cls.push('other-month');
    if (key === todayKey) cls.push('is-today');
    if (isEdge) cls.push('edge');
    else if (inRange) cls.push('in-range');
    cells.push(
      '<button type="button" class="' + cls.join(' ') + '" data-day="' + key + '"' + (isFuture ? ' disabled' : '') + '>' + d + '</button>',
    );
  }
  daysEl.innerHTML = cells.join('');

  if (sumEl) {
    if (draftFrom && draftTo) {
      const a = draftFrom <= draftTo ? draftFrom : draftTo;
      const b = draftFrom <= draftTo ? draftTo : draftFrom;
      const cnt = isoDateDiffDays(a, b);
      sumEl.textContent = a === b
        ? fmtShortDate(a) + (lang === 'zh' ? ' (单日)' : ' (1d)')
        : fmtShortDate(a) + ' → ' + fmtShortDate(b) + ' · ' + cnt + (lang === 'zh' ? ' 天' : 'd');
    } else if (draftFrom) {
      sumEl.textContent = lang === 'zh'
        ? '起点 ' + fmtShortDate(draftFrom) + '，再点选结束日'
        : 'Start ' + fmtShortDate(draftFrom) + ', pick end date';
    } else {
      sumEl.textContent = lang === 'zh' ? '点击日期选择起止范围' : 'Click start & end dates';
    }
  }
  if (applyBtn) {
    applyBtn.disabled = !draftFrom;
  }
}

function openRangePopover() {
  closeCustomSelect(false);
  const picker = document.getElementById('rangePicker');
  const trigger = document.getElementById('rangeTrigger');
  if (!picker || !trigger) return;
  const win = lastBoardData?.window;
  const todayKey = getTodayBoardKey();
  draftFrom = period === 'custom' && customFrom ? customFrom : (win?.fromDate || todayKey);
  draftTo = period === 'custom' && (customTo || customFrom) ? (customTo || customFrom) : (win?.toDate || todayKey);
  hoverDay = '';
  const anchorParts = (draftTo || todayKey).split('-').map(Number);
  if (anchorParts.length === 3) {
    calYear = anchorParts[0];
    calMonth = anchorParts[1] - 1;
  }
  renderRangeCalendar();
  picker.classList.add('open');
  trigger.setAttribute('aria-expanded', 'true');
}

function closeRangePopover() {
  const picker = document.getElementById('rangePicker');
  const trigger = document.getElementById('rangeTrigger');
  if (picker) picker.classList.remove('open');
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

document.getElementById('rangeTrigger')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const picker = document.getElementById('rangePicker');
  if (picker?.classList.contains('open')) closeRangePopover();
  else openRangePopover();
});

document.getElementById('rangePopover')?.addEventListener('click', (e) => {
  e.stopPropagation();
});

document.addEventListener('click', () => {
  closeRangePopover();
  closeCustomSelect(false);
});
document.addEventListener('keydown', (e) => {
  if (confirmResolver) {
    if (e.key === 'Escape') {
      e.preventDefault();
      resolveConfirmDialog(false);
    }
    return;
  }
  if (activeCustomSelect) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCustomSelect(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setMenuFocusIndex(activeCustomFocusIdx + 1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setMenuFocusIndex(activeCustomFocusIdx - 1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      setMenuFocusIndex(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      setMenuFocusIndex(activeCustomSelect.options.length - 1);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const opt = activeCustomSelect.options[activeCustomFocusIdx];
      if (opt) {
        const changed = activeCustomSelect.value !== opt.value;
        activeCustomSelect.value = opt.value;
        updateCustomSelectTrigger(activeCustomSelect);
        if (changed) activeCustomSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      closeCustomSelect(true);
      return;
    }
  }
  if (e.key === 'Escape') closeRangePopover();
});

document.querySelectorAll('#periodPresets button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextPeriod = btn.getAttribute('data-p') || 'today';
    period = nextPeriod;
    customFrom = '';
    customTo = '';
    if (!chartModeManual) {
      chartMode = (period === 'today' || period === 'yesterday') ? 'hourly' : 'daily';
    }
    updateRangeTriggerLabel(null);
    closeRangePopover();
    fetchBoard({ triggerBtn: document.getElementById('rangeTrigger') });
  });
});

document.getElementById('calPrevBtn')?.addEventListener('click', () => {
  calMonth -= 1;
  if (calMonth < 0) { calMonth = 11; calYear -= 1; }
  renderRangeCalendar();
});
document.getElementById('calNextBtn')?.addEventListener('click', () => {
  calMonth += 1;
  if (calMonth > 11) { calMonth = 0; calYear += 1; }
  renderRangeCalendar();
});

document.getElementById('calDays')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button.cal-day');
  if (!btn || btn.disabled) return;
  const day = btn.getAttribute('data-day');
  if (!day) return;
  if (!draftFrom || (draftFrom && draftTo)) {
    draftFrom = day;
    draftTo = '';
    hoverDay = '';
  } else {
    if (day < draftFrom) {
      draftTo = draftFrom;
      draftFrom = day;
    } else {
      draftTo = day;
    }
    hoverDay = '';
  }
  renderRangeCalendar();
});

document.getElementById('calDays')?.addEventListener('mouseover', (e) => {
  if (!draftFrom || draftTo) return;
  const btn = e.target.closest('button.cal-day');
  if (!btn || btn.disabled) return;
  const day = btn.getAttribute('data-day') || '';
  if (day !== hoverDay) {
    hoverDay = day;
    renderRangeCalendar();
  }
});

document.getElementById('calApplyBtn')?.addEventListener('click', () => {
  if (!draftFrom) return;
  const a = draftTo && draftTo < draftFrom ? draftTo : draftFrom;
  const b = draftTo ? (draftTo < draftFrom ? draftFrom : draftTo) : draftFrom;
  period = 'custom';
  customFrom = a;
  customTo = b;
  const days = isoDateDiffDays(a, b);
  if (!chartModeManual) {
    chartMode = days === 1 ? 'hourly' : 'daily';
  }
  updateRangeTriggerLabel({ fromDate: a, toDate: b, days });
  closeRangePopover();
  fetchBoard({ triggerBtn: document.getElementById('rangeTrigger') });
});

document.querySelectorAll('#sourceFilter button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextSrc = btn.getAttribute('data-src') || 'all';
    document.querySelectorAll('#sourceFilter button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    sourceFilter = nextSrc;
    fetchBoard({ triggerBtn: btn });
  });
});

document.querySelectorAll('#chartModeTabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    chartMode = btn.getAttribute('data-mode') || 'hourly';
    chartModeManual = true;
    if (lastBoardData) renderActivityChart(lastBoardData);
  });
});

document.getElementById('memberTableHead')?.addEventListener('click', (e) => {
  const th = e.target.closest('th.sortable');
  if (!th) return;
  const key = th.getAttribute('data-sort');
  if (!key) return;
  if (sortKey === key) {
    sortDir = sortDir === 'desc' ? 'asc' : 'desc';
  } else {
    sortKey = key;
    sortDir = 'desc';
  }
  if (lastBoardData) {
    renderMemberRows(lastBoardData);
    triggerReveal(document.getElementById('memberRows'));
    if (expandedMemberId) loadMemberDetail(expandedMemberId);
  }
});

document.getElementById('exportCsvBtn').addEventListener('click', async () => {
  const btn = document.getElementById('exportCsvBtn');
  await withBtnLoading(btn, async () => {
    const qs = buildBoardQueryParams(true);
    try {
      const res = await fetch('/api/board/export.csv?' + qs.toString(), { headers: viewHeaders(), credentials: 'same-origin', redirect: 'error' });
      if (!res.ok) return;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      const tag = period === 'custom' && customFrom ? (customFrom + '_' + (customTo || customFrom)) : period;
      a.download = 'agy-family-' + tag + (sourceFilter !== 'all' ? '-' + sourceFilter : '') + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objUrl);
      showToast(lang === 'zh' ? 'CSV 报表已导出' : 'CSV exported');
    } catch {}
  });
});

function openGuideModal() {
  renderGuideBody();
  document.getElementById('guideOverlay').classList.add('open');
}
document.getElementById('guideBtn').addEventListener('click', openGuideModal);
document.getElementById('boardVersionBadge')?.addEventListener('click', openGuideModal);
document.getElementById('closeGuide').addEventListener('click', () => {
  document.getElementById('guideOverlay').classList.remove('open');
});
document.getElementById('guideOverlay').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) document.getElementById('guideOverlay').classList.remove('open');
});

document.getElementById('langBtn').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('agf_lang', lang);
  applyI18n();
  fetchBoard();
});
document.getElementById('themeBtn').addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('agf_theme', theme);
  applyTheme();
});
document.getElementById('adminBtn').addEventListener('click', () => {
  document.getElementById('adminOverlay').classList.add('open');
  if (hasAdminAuth()) {
    updateAdminHeaderTitle();
    loadAdmin().catch(() => {
      adminKey = '';
      isAdminSession = false;
      setAdminUnlockedState(false);
      updateAdminHeaderTitle();
    });
  } else {
    setAdminUnlockedState(false);
    updateAdminHeaderTitle();
    setTimeout(() => document.getElementById('adminKeyInput')?.focus(), 30);
  }
});
document.getElementById('closeAdmin').addEventListener('click', () => {
  document.getElementById('adminOverlay').classList.remove('open');
});
document.getElementById('adminOverlay').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) document.getElementById('adminOverlay').classList.remove('open');
});
document.getElementById('adminLockBtn').addEventListener('click', async () => {
  adminKey = '';
  const wasCookieAdmin = isAdminSession;
  isAdminSession = false;
  sessionStorage.removeItem('agf_admin_key');
  if (wasCookieAdmin) {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'agy-family' } }).catch(() => {});
  }
  if (lastBoardData?.viewer?.authMode === 'cli-only') {
    location.reload();
    return;
  }
  setAdminUnlockedState(false);
  document.getElementById('adminKeyInput').value = '';
  updateAdminHeaderTitle();
  setTimeout(() => document.getElementById('adminKeyInput')?.focus(), 30);
});
document.getElementById('adminLoginBtn').addEventListener('click', async () => {
  const btn = document.getElementById('adminLoginBtn');
  const enteredKey = document.getElementById('adminKeyInput').value.trim();
  document.getElementById('adminAuthErr').textContent = '';
  if (!enteredKey) return;
  await withBtnLoading(btn, async () => {
    try {
      const r = await fetch('/api/auth/admin-session', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': enteredKey, 'X-Requested-With': 'agy-family' },
        body: '{}',
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      isAdminSession = true;
      adminKey = '';
      document.getElementById('adminKeyInput').value = '';
      await loadAdmin();
    } catch (e) {
      adminKey = '';
      document.getElementById('adminAuthErr').textContent = e.message;
    }
  });
});
document.getElementById('adminKeyInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('adminLoginBtn').click();
});

document.getElementById('createMemberBtn').addEventListener('click', async () => {
  const btn = document.getElementById('createMemberBtn');
  const name = document.getElementById('newMemberName').value.trim();
  const errEl = document.getElementById('createMemberErr');
  if (errEl) errEl.textContent = '';
  if (!name) return;
  const rawQuota = document.getElementById('newQuotaPct').value.trim();
  const quotaPct = rawQuota === '' ? null : Number(rawQuota);
  const rawEmail = (document.getElementById('newMemberEmail')?.value || '').trim();
  await withBtnLoading(btn, async () => {
    try {
      const res = await adminReq('/api/admin/members', {
        method: 'POST',
        body: JSON.stringify({
          name,
          role: document.getElementById('newMemberRole').value,
          color: document.getElementById('newMemberColor').value,
          quotaPct,
          ...(rawEmail ? { email: rawEmail } : {}),
        }),
      });
      document.getElementById('newMemberName').value = '';
      document.getElementById('newQuotaPct').value = '';
      if (document.getElementById('newMemberEmail')) document.getElementById('newMemberEmail').value = '';
      showInvite(res.inviteUri, res.member.name);
      showToast(lang === 'zh' ? '成员已创建，点击按钮即可复制接入命令' : 'Member created');
      await loadAdmin();
      await fetchBoard({ silent: true });
    } catch (e) {
      if (errEl) errEl.textContent = e.message;
    }
  });
});
document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const btn = document.getElementById('saveSettingsBtn');
  const nextViewKey = document.getElementById('setViewKey').value.trim();
  const msg = document.getElementById('settingsMsg');
  await withBtnLoading(btn, async () => {
    try {
      await adminReq('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          boardTitle: document.getElementById('setBoardTitle').value.trim(),
          boardAccessMode: document.getElementById('setAccessMode')?.value === 'cli-only' ? 'cli-only' : 'public',
          maskPublicEmail: document.getElementById('setMaskEmail')?.value === 'true',
          maskPublicIp: document.getElementById('setMaskIp')?.value === 'true',
          defaultDailyCapUsd: 0,
          defaultWeeklyCapUsd: 0,
          defaultCycleCapUsd: 0,
          warnPct: Number(document.getElementById('setWarnPct').value),
          offlineAlertHours: Number(document.getElementById('setOfflineHrs').value),
          syncIntervalSeconds: Number(document.getElementById('setSyncInterval').value),
          timezoneOffsetMin: Number(document.getElementById('setTimezone').value),
          boardViewKey: nextViewKey,
          minClientVersion: (document.getElementById('setMinClientVer')?.value || '').trim(),
        }),
      });
      if (nextViewKey) {
        urlKey = nextViewKey;
        localStorage.setItem('agf_view_key', nextViewKey);
      }
      msg.style.color = 'var(--good)';
      msg.textContent = lang === 'zh' ? '已保存' : 'Saved';
      showToast(lang === 'zh' ? '配置已保存' : 'Settings saved');
      await fetchBoard({ silent: true });
    } catch (e) {
      msg.style.color = 'var(--danger)';
      msg.textContent = e.message;
    }
  });
});
document.getElementById('saveNotifyBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('saveNotifyBtn');
  const msg = document.getElementById('notifyMsg');
  await withBtnLoading(btn, async () => {
    try {
      await adminReq('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          webhookType: document.getElementById('setWebhookType').value,
          webhookUrl: document.getElementById('setWebhookUrl').value.trim(),
        }),
      });
      if (msg) {
        msg.style.color = 'var(--good)';
        msg.textContent = lang === 'zh' ? '已保存' : 'Saved';
      }
      showToast(lang === 'zh' ? '通知设置已保存' : 'Notification settings saved');
    } catch (e) {
      if (msg) {
        msg.style.color = 'var(--danger)';
        msg.textContent = e.message;
      }
    }
  });
});
document.getElementById('syncPricingBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('syncPricingBtn');
  await withBtnLoading(btn, async () => {
    try {
      const res = await adminReq('/api/admin/pricing-sync', { method: 'POST', body: JSON.stringify({ source: 'auto' }) });
      showToast(
        lang === 'zh'
          ? '已从 ' + res.source + ' 同步 ' + res.count + ' 个模型最新单价'
          : 'Synced ' + res.count + ' model rates from ' + res.source,
      );
      await loadAdmin();
      await fetchBoard({ silent: true });
    } catch (e) {
      showToast(e.message, 'err');
    }
  });
});

document.getElementById('testWebhookBtn').addEventListener('click', async () => {
  const btn = document.getElementById('testWebhookBtn');
  const msg = document.getElementById('notifyMsg');
  await withBtnLoading(btn, async () => {
    try {
      const res = await adminReq('/api/admin/webhook-test', { method: 'POST' });
      if (msg) {
        msg.style.color = res.sent ? 'var(--good)' : 'var(--danger)';
        msg.textContent = res.sent ? (lang === 'zh' ? '测试通知已发送' : 'Test alert sent') : (res.error || res.reason || 'Failed');
      }
      if (res.sent) showToast(lang === 'zh' ? '测试通知已发送' : 'Test alert sent');
    } catch (e) {
      if (msg) {
        msg.style.color = 'var(--danger)';
        msg.textContent = e.message;
      }
    }
  });
});

applyI18n();
scheduleAutoRefresh();
fetchBoard();
</script>
</body>
</html>`;
}
