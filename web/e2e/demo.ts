// A small fake companion for the browser test and the screenshots. Its camera shows a drawn
// shelf, so no picture with a license is in this repository.

import {
  CompareView, PAGE_CLASS, ScanScreen, ScanSettings, loadTexts, scanStyles,
  type ScanCommand, type ScanHost, type ScanReader, type ScanRow, type ScanState,
} from '../src/screen';

const TITLES: Array<[string, string]> = [
  ['NIGHT FERRY', '#1d4e6b'], ['SALT ROAD', '#8f4526'], ['KITE SEASON', '#44612a'],
  ['HARBOR LIGHTS', '#6a2f5f'], ['GLASS ORCHARD', '#23615c'],
];

/** A shelf that moves a little, as a phone in a hand does. `away` empties it. */
function shelf(): { canvas: HTMLCanvasElement; away: boolean } {
  const scene = { canvas: document.createElement('canvas'), away: false };
  const { canvas } = scene;
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const draw = (): void => {
    const move = Math.sin(performance.now() / 400) * 3;
    ctx.fillStyle = '#2f2118';
    ctx.fillRect(0, 0, 1080, 1080);
    ctx.fillStyle = '#6b4a30';
    ctx.fillRect(0, 1000, 1080, 80);
    if (!scene.away) {
      TITLES.forEach(([title, color], i) => {
        const x = 120 + i * 170 + move;
        ctx.fillStyle = color;
        ctx.fillRect(x, 90 + (i % 3) * 30, 160, 910 - (i % 3) * 30);
        ctx.save();
        ctx.translate(x + 80, 560);
        ctx.rotate(Math.PI / 2);
        ctx.fillStyle = '#f5f1e6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 74px sans-serif';
        ctx.fillText(title, 0, 0);
        ctx.restore();
      });
    }
    setTimeout(draw, 60);
  };
  draw();
  return scene;
}

const AI: ScanReader = { ai: true, name: 'Gemma at home', pictures: true, problem: '', why: '' };
const PHONE: ScanReader = { ai: false, name: '', pictures: false, problem: '', why: 'ai_not_chosen' };
const NO_AI: ScanReader = { ...PHONE, problem: 'ai_gone', why: 'ai_gone' };
const ROW: ScanRow = {
  id: '', state: 'ready', note: '', photos: [], fields: {}, certainty: 0.9, by: 'phone', reader_name: '',
  other_home: '', item_id: null, request_id: null, passed: null, left: null, hold: 0, later: 0,
};
const nice = (text: string): string => text.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

interface Demo {
  commands: ScanCommand[];
  scene: { away: boolean };
  screen: ScanScreen;
  state: ScanState;
  push(change: Partial<ScanState>): void;
  sizes: Array<[string, number, number]>;
  /** The next command fails with this message. */
  fail: string | null;
}

async function open(kind: 'ai' | 'phone' | 'problem', language = 'en'): Promise<void> {
  const scene = shelf();
  const stream = scene.canvas.captureStream(15);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => stream.clone() } });
  const say = await loadTexts(language);
  const files = new Map<string, Blob>();
  const demo: Partial<Demo> = { commands: [], scene, sizes: [], fail: null };
  const push = (change: Partial<ScanState>): void => {
    demo.state = { ...(demo.state as ScanState), ...change };
    demo.screen?.update(demo.state);
  };
  const edit = (id: string, change: Partial<ScanRow>): void =>
    push({ rows: (demo.state as ScanState).rows.map((r) => (r.id === id ? { ...r, ...change } : r)) });
  const host: ScanHost = {
    say,
    photo: async (file) => URL.createObjectURL(files.get(file) as Blob),
    confirm: async () => true,
    back: () => undefined,
    done: () => undefined,
    async send(command) {
      if (demo.fail !== null) {
        const message = demo.fail;
        demo.fail = null;
        throw new Error(message);
      }
      demo.commands?.push(command);
      const state = demo.state as ScanState;
      if (command.do === 'add') {
        const file = `${command.id}.jpg`;
        files.set(file, command.photo);
        const image = await createImageBitmap(command.photo);
        demo.sizes?.push([command.titles[0] ?? '', image.width, image.height]);
        const row = { ...ROW, id: command.id, photos: [{ file, side: command.side }] };
        const title = nice(command.titles[0] ?? '');
        push({
          rows: [...state.rows, state.reader.ai
            ? { ...row, state: 'waiting', certainty: 0, by: '', reader_name: state.reader.name, hold: command.auto ? 5 : 0 }
            : title ? { ...row, fields: { title }, choices: [{ id: 'a', title, sub: 'DVD · 2004' }] } : { ...row, state: 'failed', note: 'scan_no_title' }],
        });
      } else if (command.do === 'remove') push({ rows: state.rows.filter((r) => r.id !== command.id) });
      else if (command.do === 'wait_for_back') edit(command.id, { hold: command.on ? 60 : 0 });
      else if (command.do === 'auto') push({ auto: command.on });
      else if (command.do === 'use_phone') push({ reader: PHONE });
      else if (command.do === 'set_title') edit(command.id, { state: 'ready', fields: { title: command.title }, choices: undefined });
      else if (command.do === 'phone_result') edit(command.id, { state: 'ready', by: 'phone', fields: { title: nice(command.titles[0] ?? '') } });
      else if (command.do === 'confirm') {
        const row = state.rows.find((r) => r.id === command.id) as ScanRow;
        const title = row.choices?.find((c) => c.id === command.choice)?.title ?? String(row.fields.title);
        push({
          rows: state.rows.filter((r) => r !== row),
          added: [...state.added, { id: row.id, title, sub: 'DVD', file: row.photos[0]?.file ?? '', by: row.by, reader_name: row.reader_name, certainty: row.certainty }],
        });
      }
    },
  };
  const reader = { ai: AI, phone: PHONE, problem: NO_AI }[kind];
  demo.state = { place: 'Living room › TV shelf › Shelf 2', reader, rows: [], added: [], auto: true };
  demo.screen = new ScanScreen(host, demo.state);
  demo.push = push;
  Object.assign(window, { demo });
  page().append(demo.screen.element);
  await demo.screen.open();
}

function page(): HTMLElement {
  document.body.innerHTML = `<style>body { margin: 0; padding: 12px; font-family: sans-serif; background: #eef1f3; } ${scanStyles}</style><div class="${PAGE_CLASS}"></div>`;
  return document.body.querySelector(`.${PAGE_CLASS}`) as HTMLElement;
}

/** A list with each state, for the screenshots. */
function examples(): void {
  const { demo } = window as unknown as { demo: Demo };
  const file = demo.state.rows[0]?.photos ?? [];
  const row = (id: string, title: string, more: Partial<ScanRow>): ScanRow => ({ ...ROW, id, photos: file, fields: { title }, reader_name: AI.name, by: 'ai', ...more });
  demo.push({
    added: [{ id: 'x', title: 'Night Ferry', sub: 'DVD', file: file[0]?.file ?? '', by: 'ai', reader_name: AI.name, certainty: 0.95 }],
    rows: [
      row('1', 'Glass Orchard', { certainty: 0.5, choices: [{ id: 'a', title: 'Glass Orchard', sub: 'DVD · 2011' }, { id: 'b', title: 'Glass Orchid', sub: 'DVD · 1998' }] }),
      row('2', 'Harbor Lights', { other_home: 'Home Keeper Library' }),
      row('3', '', { state: 'failed', note: 'scan_ai_failed', by: '' }),
      row('4', 'Salt Road', { fields: { title: 'Salt Road', format: 'DVD', year: 2004 } }),
      row('5', '', { state: 'reading', passed: 80, left: 100, request_id: 'r', by: '' }),
      row('6', '', { state: 'waiting', left: 300, by: '' }),
      row('7', '', { state: 'waiting', hold: 5, by: '' }),
    ],
  });
}

async function compare(language = 'en'): Promise<void> {
  const view = new CompareView({
    say: await loadTexts(language), name: AI.name, done: async () => undefined,
    differences: [
      { field: 'title', old: 'Night Fery', new: 'Night Ferry', by_hand: false, selected: true },
      { field: 'creator', old: '', new: 'R. Calder', by_hand: false, selected: true },
      { field: 'year', old: 2003, new: 2004, by_hand: true, selected: false },
    ],
  });
  page().append(view.element);
}

async function settings(language = 'en'): Promise<void> {
  const none = async (): Promise<void> => undefined;
  const view = new ScanSettings(
    { say: await loadTexts(language), set: none, deletePhotos: none, readAgain: () => undefined, confirm: async () => true },
    { setting: 'ai', picked: '', entities: [{ id: 'ai_task.gemma', name: 'Gemma at home' }], reader: { ...PHONE }, photos: { count: 412, bytes: 54e6 }, on_phone: 38 },
    language,
  );
  page().append(view.element);
}

Object.assign(window, { openDemo: open, examples, compare, settings });
