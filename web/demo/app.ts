// The test page for a real phone: the real scan screens, camera and text reader, with no
// Home Assistant and no AI.

import { camLogLines } from '../src/camera';
import { canReadText, type OcrClient } from '../src/ocr-client';
import { PAGE_CLASS, ScanScreen, loadTexts, scanStyles } from '../src/screen';
import { esc } from '../src/screen/html';
import { titleCandidates } from '../src/title';
import { DemoCompanion, PHONE, PRETEND_AI } from './companion';
import { loadReader, lockNetwork } from './offline';
import { STEPS, noAnswer, report, type Answer, type Results } from './report';
import { pageStyles } from './style';

declare const VERSION: string;
const KEY = 'scanner-test';
const app = document.getElementById('app') as HTMLElement;

function stored(): Results {
  const empty: Results = { phone: '', browser: navigator.userAgent, loadMs: 0, starts: 0, answers: {} };
  try {
    return { ...empty, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Results>), browser: navigator.userAgent };
  } catch {
    return empty;
  }
}

/** The page keeps the results, because a phone can stop a page that uses much memory. */
function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(results));
  } catch {
    // A private window can have no storage. The results are then only on the page.
  }
}

const results = stored();
const answer = (id: string): Answer => (results.answers[id] ??= noAnswer());

/** Chrome on Android hides the model and the version in its usual text. */
async function browser(): Promise<void> {
  const data = (navigator as { userAgentData?: { getHighEntropyValues(names: string[]): Promise<Record<string, unknown>> } }).userAgentData;
  const more = await data?.getHighEntropyValues(['model', 'platform', 'platformVersion', 'fullVersionList']).catch(() => undefined);
  if (!more) return;
  const names = (more.fullVersionList as Array<{ brand: string; version: string }> | undefined)?.map((b) => `${b.brand} ${b.version}`).join(', ') ?? '';
  results.browser = `${navigator.userAgent} | ${[more.model, more.platform, more.platformVersion, names].filter(Boolean).join(' ')}`;
}

const page = (html: string): void => {
  app.innerHTML = html;
  scrollTo(0, 0);
};
const on = (selector: string, act: (element: HTMLElement) => void): void =>
  app.querySelectorAll<HTMLElement>(selector).forEach((element) => element.addEventListener('click', () => act(element)));

function home(start: (() => Promise<OcrClient>) | null, problem = ''): void {
  const done = STEPS.some((s) => answer(s.id).result);
  page(`<h1>Home Keeper Scanner test</h1>
<p>This page has the real scan screens, the real camera and the real text reader. You need about 5 minutes, a shelf, and 3 movies, games, books or CDs.</p>
<div class="box"><b>No picture leaves this page.</b> ${start
    ? 'All files are loaded. The browser now blocks each network call of this page, so you can also turn off the network.'
    : 'First the page loads its files. Then the browser blocks each network call of this page.'}
Your results stay in this browser until you copy or delete them.</div>
<div class="box"><p role="status" id="load">${esc(problem || (start ? 'The page is ready.' : 'The page loads the text reader, about 10 MB.'))}</p>
<label>Your phone, for example "iPhone 15" or "Pixel 8"<input class="t" id="phone" value="${esc(results.phone)}" autocomplete="off"></label>
<div class="row"><button class="t main" id="start"${start ? '' : ' disabled'}>Start the test</button>${done ? '<button class="t" id="see">See the results</button><button class="t" id="clear">Delete the results</button>' : ''}</div></div>
<h2>The steps</h2><ol>${STEPS.map((s) => `<li><b>${esc(s.name)}.</b> ${esc(s.todo)}</li>`).join('')}</ol>
<h2>What this page cannot show</h2>
<ul><li><b>The Home Assistant apps.</b> They show pages in a part of their own, which can have other camera rules and less memory. Your browser can work while an app does not.</li>
<li><b>A real AI.</b> The "Pretend AI" waits 20 seconds and then gives the text that the phone read. It shows the list, and not how well an AI reads.</li>
<li><b>The search for the correct title,</b> and the save to a library.</li></ul>
<p class="muted">Version ${esc(VERSION)}. The code and the licenses are at <a href="https://github.com/prestomation/ha-home-keeper-scanner" rel="noreferrer">github.com/prestomation/ha-home-keeper-scanner</a>.</p>`);
  const phone = app.querySelector('#phone') as HTMLInputElement;
  phone.addEventListener('input', () => {
    results.phone = phone.value;
    save();
  });
  on('#see', () => summary(start));
  on('#clear', () => {
    if (!confirm('Delete the results of this test?')) return;
    results.answers = {};
    results.starts = 1;
    save();
    home(start, problem);
  });
  // After a restart of the page, go on at the first open step.
  const open = STEPS.findIndex((s) => !answer(s.id).result);
  if (start) on('#start', () => void scan(start, Math.max(0, open)));
}

async function scan(start: () => Promise<OcrClient>, first: number): Promise<void> {
  let index = first;
  const say = await loadTexts('en');
  page(`<div class="bar"></div><div class="todo" tabindex="-1"></div><div class="${PAGE_CLASS}"></div>`);
  const bar = app.querySelector('.bar') as HTMLElement;
  const text = app.querySelector('.todo') as HTMLElement;
  const place = app.querySelector(`.${PAGE_CLASS}`) as HTMLElement;
  const step = (): (typeof STEPS)[number] => STEPS[index];
  const reader = (): typeof PHONE => (step().ai ? PRETEND_AI : PHONE);
  // `screen` has the state first, and then the companion changes it.
  const companion: DemoCompanion = new DemoCompanion(reader(), () => performance.now() / 1000, (state) => screen.update(state));
  const close = (): void => {
    clearInterval(timer);
    size.disconnect();
    screen.close();
  };
  const finish = (): void => {
    close();
    summary(start);
  };
  const screen: ScanScreen = new ScanScreen({
    say,
    photo: (file) => companion.photo(file),
    confirm: async (title, body) => confirm(`${title}\n\n${body}`),
    back: finish,
    done: finish,
    async send(command) {
      if (command.do === 'add') answer(step().id).pictures.push(`${command.side}, ${command.auto ? 'automatic' : 'button'}, "${command.titles[0] ?? ''}"`);
      save();
      await companion.send(command);
    },
  }, companion.state(), {
    canRead: canReadText,
    async startReader() {
      const client = await start();
      results.loadMs = client.loadMs;
      return {
        close: () => client.close(),
        async read(image, options) {
          const result = await client.read(image, options);
          answer(step().id).readings.push({ ms: result.ms, title: titleCandidates(result.lines)[0]?.text ?? '' });
          return result;
        },
      };
    },
  });
  const showStep = (): void => {
    const { name, todo, good } = step();
    text.innerHTML = `<b>${esc(name)}.</b> ${esc(todo)}<p class="muted">Good: ${esc(good)}</p>`;
    bar.innerHTML = `<b>Step ${index + 1} of ${STEPS.length}</b><div class="row"><button class="t" data-result="good">Good</button><button class="t" data-result="bad">Not good</button><button class="t" data-result="">Skip</button></div>`;
    bar.querySelectorAll<HTMLElement>('[data-result]').forEach((button) => button.addEventListener('click', () => {
      answer(step().id).result = button.dataset.result as Answer['result'];
      save();
      if (index + 1 === STEPS.length) return finish();
      const before = reader();
      index++;
      if (reader() !== before) companion.use(reader());
      showStep();
      scrollTo(0, 0);
      text.focus({ preventScroll: true });
    }));
  };
  const size = new ResizeObserver(() => place.style.setProperty('--hks-top', `${bar.offsetHeight}px`));
  size.observe(bar);
  const timer = setInterval(() => companion.tick(), 500);
  showStep();
  place.append(screen.element);
  await screen.open();
}

function summary(start: (() => Promise<OcrClient>) | null): void {
  page(`<h1>The results</h1><p>Say what went wrong, if something did. Then copy the report and paste it in the chat. It has the titles that the phone read, your phone and your browser. It has no picture.</p>
<div class="box">${STEPS.map((s, i) => `<div class="item"><b>${i + 1}. ${esc(s.name)}</b><div class="row" role="group" aria-label="${esc(s.name)}">${(['good', 'bad', ''] as const)
    .map((r) => `<button class="t" data-step="${s.id}" data-set="${r}" aria-pressed="${answer(s.id).result === r}">${{ good: 'Good', bad: 'Not good', '': 'Not done' }[r]}</button>`).join('')}</div>
<label class="muted">Note<input class="t" data-note="${s.id}" value="${esc(answer(s.id).note)}" autocomplete="off"></label></div>`).join('')}</div>
<div class="row"><button class="t main" id="copy">Copy the report</button><button class="t" id="again">Back to the start</button></div>
<p role="status" id="copied"></p><textarea class="t" readonly aria-label="The report"></textarea>`);
  const text = app.querySelector('textarea') as HTMLTextAreaElement;
  const show = (): void => {
    save();
    text.value = report(results, VERSION, camLogLines());
  };
  show();
  on('[data-set]', (button) => {
    answer(button.dataset.step as string).result = button.dataset.set as Answer['result'];
    button.parentElement?.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    show();
  });
  app.querySelectorAll<HTMLInputElement>('[data-note]').forEach((input) => input.addEventListener('input', () => {
    answer(input.dataset.note as string).note = input.value;
    show();
  }));
  on('#copy', () => {
    const told = app.querySelector('#copied') as HTMLElement;
    navigator.clipboard.writeText(text.value).then(
      () => (told.textContent = 'The report is copied.'),
      () => {
        text.select();
        told.textContent = 'The browser did not copy it. The text is selected, so copy it by hand.';
      },
    );
  });
  on('#again', () => home(start));
}

async function main(): Promise<void> {
  document.head.append(Object.assign(document.createElement('style'), { textContent: pageStyles + scanStyles }));
  results.starts++;
  save();
  home(null, canReadText() ? '' : 'This browser cannot read text. Use a newer browser.');
  void browser();
  if (!canReadText()) return;
  try {
    const start = await loadReader();
    lockNetwork();
    home(start);
  } catch (err) {
    home(null, `The page did not load: ${(err as Error).message}. Load it again.`);
  }
}

void main();
