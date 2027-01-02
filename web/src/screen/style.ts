// The style of the scan screens. Put it 1 time in the page or the shadow root.
//
// The colors come from the theme of Home Assistant.

export const scanStyles = `
.hks-page { container: hks-page / inline-size; }
.hks { --hks-blue: var(--primary-color, #03a9f4); --hks-ink: var(--primary-text-color, #1c1c1c); --hks-dim: var(--secondary-text-color, #5e5e5e);
  --hks-card: var(--card-background-color, #fff); --hks-line: var(--divider-color, #ddd);
  --hks-link: color-mix(in srgb, var(--hks-blue) 65%, var(--hks-ink));
  --hks-soft: color-mix(in srgb, var(--hks-blue) 16%, var(--hks-card));
  --hks-ok: color-mix(in srgb, var(--success-color, #43a047) 18%, var(--hks-card));
  --hks-warn: color-mix(in srgb, var(--warning-color, #ffa600) 24%, var(--hks-card));
  --hks-bad: color-mix(in srgb, var(--error-color, #db4437) 18%, var(--hks-card));
  display: block; color: var(--hks-ink); background: var(--hks-card); border: 1px solid var(--hks-line); border-radius: 12px; overflow: clip; font-size: 14px; line-height: 1.4; text-align: start; }
.hks *, .hks *::before { box-sizing: border-box; }
.hks [hidden] { display: none !important; }
.hks button, .hks input, .hks select { font: inherit; color: inherit; }
.hks button { cursor: pointer; }
.hks button:disabled, .hks button[aria-disabled=true] { cursor: default; opacity: .45; }
.hks :focus-visible { outline: 3px solid var(--hks-link); outline-offset: 2px; }
.hks b { font-weight: 500; overflow-wrap: anywhere; }
.hks small { display: block; color: var(--hks-dim); font-size: 13px; overflow-wrap: anywhere; }
.hks p { margin: 0; }
.hks-head { display: flex; align-items: center; gap: 6px; min-height: 56px; padding: 4px 8px; border-bottom: 1px solid var(--hks-line); font-size: 17px; font-weight: 500; }
.hks-head span { overflow-wrap: anywhere; }
.hks-x { flex: none; display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 50%; background: none; }
.hks-cols { display: grid; gap: 12px; padding: 12px; }
.hks-cols > div { min-width: 0; }
.hks[data-view=summary] .hks-left { display: none; }
/* The reader is always in view. \`--hks-top\` is the height of a fixed bar of the page. */
.hks-who { position: sticky; top: var(--hks-top, 0px); z-index: 5; padding: 10px 12px 0; background: var(--hks-card); }
.hks-reader { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: var(--hks-soft); }
.hks-reader.phone { background: var(--hks-ok); }
.hks-reader.bad { background: var(--hks-warn); }
.hks-reader svg { flex: none; }
.hks-reader b, .hks-reader span { display: block; }
.hks-reader .hks-btn { margin-top: 8px; }
.hks-cam { position: relative; height: min(44vh, 420px); min-height: 220px; border-radius: 10px; overflow: hidden; background: #111; }
.hks-video, .hks-spines { position: absolute; inset: 0; }
.hks-cam video { width: 100%; height: 100%; object-fit: cover; }
.hks-guide { position: absolute; border: 3px solid #fff; border-radius: 10px; box-shadow: 0 0 0 999px #0006; pointer-events: none; }
.hks-spines button { position: absolute; padding: 0; border: 1px solid #fff8; border-radius: 3px; background: none; }
.hks-spines button[aria-pressed=true] { border: 3px solid #ffd54a; z-index: 1; box-shadow: 0 0 0 1px #0008; }
.hks-chip { position: absolute; left: 10px; bottom: 10px; z-index: 2; max-width: calc(100% - 20px); padding: 4px 12px; border-radius: 16px; background: #000c; color: #fff; pointer-events: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hks-over { position: absolute; inset: 0; z-index: 3; display: grid; place-content: center; justify-items: center; gap: 10px; padding: 16px; pointer-events: none; }
.hks-over > * { pointer-events: auto; }
.hks-msg { max-width: 34ch; color: #fff; text-align: center; }
.hks-restart { position: absolute; inset: 0; border: 0; background: #000b; color: #fff !important; font-weight: 500; }
.hks-light { position: absolute; top: 8px; right: 8px; background: #0008; color: #fff !important; }
.hks-light[aria-pressed=true] { background: #fff; color: #111 !important; }
.hks-shot { margin-top: 10px; }
.hks-shot p { margin-top: 6px; color: var(--hks-dim); font-size: 13px; text-align: center; }
.hks-line { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
/* A long word, such as in Russian, needs the whole width, so the large button has its own line. */
.hks-line > .hks-take { order: 1; margin: 0 auto; }
.hks-line::after { content: ''; flex: 1 1 100%; order: 0; }
.hks-take { width: 60px; height: 60px; border: 4px solid var(--hks-blue); border-radius: 50%; background: var(--hks-blue); box-shadow: inset 0 0 0 4px var(--hks-card); }
.hks-switch { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0; border: 0; background: none; text-align: start; font-size: 13px !important; flex: 0 1 auto; max-width: 48%; }
.hks-switch i { position: relative; flex: none; width: 36px; height: 20px; border-radius: 10px; background: var(--hks-dim); }
.hks-switch i::before { content: ''; position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; }
.hks-switch[aria-checked=true] i { background: var(--hks-blue); }
.hks-switch[aria-checked=true] i::before { left: 19px; }
.hks-seg { display: inline-flex; max-width: 100%; border: 1px solid var(--hks-blue); border-radius: 20px; overflow: hidden; }
.hks-seg { flex-shrink: 0; }
.hks-seg button { min-height: 40px; padding: 4px 12px; border: 0; background: none; color: var(--hks-link); font-weight: 500; }
.hks-seg button[aria-checked=true] { background: var(--hks-soft); color: var(--hks-ink); box-shadow: inset 0 0 0 1px var(--hks-blue); }
.hks-seg button:first-child { border-radius: 19px 0 0 19px; }
.hks-seg button:last-child { border-radius: 0 19px 19px 0; }
.hks-seg button:focus-visible { outline-offset: -3px; border-radius: 20px; }
.hks-btn { min-height: 40px; padding: 6px 16px; border: 0; border-radius: 20px; background: var(--hks-soft); font-weight: 500; }
.hks-btn.primary { background: var(--hks-blue); color: var(--text-primary-color, #fff); }
.hks-btn.text { padding: 6px 10px; background: none; color: var(--hks-link); }
.hks-list:focus, .hks-row:focus:not(:focus-visible), .hks-head span:focus { outline: none; }
.hks-manual { text-align: center; }
.hks-debug { margin: 8px 0 0; padding: 8px; font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--hks-soft); }
.hks-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.hks-say:not(:empty) { margin-bottom: 8px; }
.hks-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 8px; border: 1px solid var(--hks-line); border-radius: 10px; }
.hks-row img, .hks-blank { flex: none; width: 40px; height: 56px; object-fit: cover; border-radius: 4px; background: var(--hks-line); }
.hks-main { flex: 1 1 130px; min-width: 0; }
.hks-main b { display: block; font-size: 15px; }
.hks-row .hks-x { width: 36px; height: 44px; margin-inline: -6px; color: var(--hks-dim); }
.hks-tag { display: inline-block; margin-top: 3px; padding: 2px 9px; border-radius: 10px; font-size: 13px; background: var(--hks-soft); }
.hks-tag.ok { background: var(--hks-ok); }
.hks-tag.warn { background: var(--hks-warn); }
.hks-tag.bad { background: var(--hks-bad); }
.hks-acts { display: flex; flex: 1 1 100%; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.hks-acts:empty { display: none; }
.hks-home { flex: 1 1 100%; padding: 6px 10px; border-radius: 8px; background: var(--hks-warn); }
.hks-others { flex: 1 1 100%; display: grid; gap: 4px; }
.hks-others button { min-height: 44px; padding: 6px 10px; border: 1px solid var(--hks-line); border-radius: 8px; background: none; text-align: start; }
.hks-type { flex: 1 1 100%; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.hks-type input { flex: 1 1 100%; min-height: 44px; padding: 6px 12px; border: 1px solid var(--hks-dim); border-radius: 8px; background: none; font-size: 16px; }
.hks-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--hks-line); }
.hks-foot > span { flex: 1; }
.hks-counts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; text-align: center; }
.hks-counts div { padding: 10px; border-radius: 10px; background: var(--hks-soft); }
.hks-counts b { display: block; font-size: 24px; line-height: 1.2; }
.hks-sum:not(:empty) { margin-bottom: 12px; }
.hks-none { padding: 20px; color: var(--hks-dim); text-align: center; }
.hks-compare h2 { margin: 0; padding: 16px 16px 4px; font-size: 18px; font-weight: 500; }
.hks-compare > p { padding: 0 16px; }
.hks-compare table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.hks-compare th, .hks-compare td { padding: 8px; border-bottom: 1px solid var(--hks-line); text-align: start; vertical-align: top; font-weight: 400; overflow-wrap: anywhere; }
.hks-compare th { color: var(--hks-dim); font-size: 13px; }
.hks-compare th:first-child, .hks-compare td:first-child { width: 44px; padding-inline-start: 12px; }
.hks-compare input { width: 22px; height: 22px; margin: 2px 0; accent-color: var(--hks-blue); }
.hks-hand { margin-top: 4px; padding: 1px 8px; border-radius: 8px; background: var(--hks-warn); color: inherit !important; width: fit-content; }
.hks-set { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 14px 16px; border-bottom: 1px solid var(--hks-line); }
.hks-set:last-of-type { border-bottom: 0; }
.hks-set > div:first-child { flex: 1 1 220px; }
.hks-set select { max-width: 100%; min-height: 44px; padding: 6px 10px; border: 1px solid var(--hks-dim); border-radius: 8px; background: var(--hks-card); }
.hks-settings .hks-say { padding: 0 16px; }
@container hks-page (min-width: 720px) {
  .hks[data-view=camera] .hks-cols { grid-template-columns: 1.1fr 1fr; gap: 16px; }
  .hks-cam { height: min(56vh, 520px); }
  .hks-line { display: grid; grid-template-columns: 1fr auto 1fr; }
  .hks-line::after { display: none; }
  .hks-line > .hks-take { order: 0; }
  .hks-line > :first-child { justify-self: start; }
  .hks-line > :last-child { justify-self: end; max-width: none; }
}
`;

/** The parent of the screen needs this class, so the layout follows its width. */
export const PAGE_CLASS = 'hks-page';
