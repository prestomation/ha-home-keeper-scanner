export const pageStyles = `
:root { color-scheme: light dark; --primary-color: #03a9f4; --primary-background-color: #eef1f3; --card-background-color: #fff; --primary-text-color: #1c1c1c; --secondary-text-color: #5b5b5b; --divider-color: #d9dde0; }
@media (prefers-color-scheme: dark) { :root { --primary-background-color: #111; --card-background-color: #1c1c1c; --primary-text-color: #e6e6e6; --secondary-text-color: #a8a8a8; --divider-color: #3a3a3a; } }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: var(--primary-background-color); color: var(--primary-text-color); }
main { max-width: 1100px; margin: 0 auto; padding: 12px; }
h1 { font-size: 24px; margin: 8px 0; } h2 { font-size: 18px; margin: 20px 0 6px; }
.box { background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 12px; padding: 12px 14px; margin: 12px 0; }
.muted { color: var(--secondary-text-color); }
button.t { font: inherit; min-height: 44px; padding: 8px 16px; border-radius: 22px; border: 1px solid var(--divider-color); background: none; color: inherit; cursor: pointer; }
button.t.main { background: #0277bd; border-color: #0277bd; color: #fff; } button.t:disabled { opacity: .5; }
button.t[aria-pressed=true] { background: #0277bd; border-color: #0277bd; color: #fff; }
:focus-visible { outline: 3px solid #ffb300; outline-offset: 2px; }
input.t, textarea.t { box-sizing: border-box; width: 100%; font: inherit; padding: 10px; border: 1px solid var(--divider-color); border-radius: 8px; background: var(--card-background-color); color: inherit; }
textarea.t { font: 13px/1.5 ui-monospace, monospace; height: 320px; }
.bar { position: sticky; top: 0; z-index: 9; box-sizing: border-box; background: var(--card-background-color); border-bottom: 1px solid var(--divider-color); margin: -12px -12px 12px; padding: 8px 12px; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; } .bar .row { margin: 0; flex-wrap: nowrap; } .bar button.t { padding: 8px 12px; white-space: nowrap; }
.todo { margin-bottom: 12px; line-height: 1.4; } .todo p { margin: 4px 0 0; } .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
ol { padding-left: 24px; } li { margin: 6px 0; }
.item { padding: 10px 0; border-top: 1px solid var(--divider-color); }
`;
