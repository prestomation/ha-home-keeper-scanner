// The test page for a real phone: the real scan screens, camera and text reader, with no
// Home Assistant and no AI.

import { camLogLines } from '../src/camera';
import { canReadText, type OcrClient } from '../src/ocr-client';
import { PAGE_CLASS, ScanScreen, loadTexts, scanStyles } from '../src/screen';
import { esc } from '../src/screen/html';
import { titleCandidates } from '../src/title';
import { AI_SECONDS, DemoCompanion, PHONE, PRETEND_AI } from './companion';
import { loadReader, lockNetwork } from './offline';
import { STEPS, afterLoad, answerStep, cleared, hasResults, nextStep, noAnswer, noResults, readerProblem, report, type Answer, type Results } from './report';
import { pageStyles } from './style';

declare const VERSION: string;
const KEY = 'scanner-test';
const DOUBLE_TAP_MS = 500;
const app = document.getElementById('app') as HTMLElement;
/** Starts a text reader. It is null until the page has all its files. */
let start: (() => Promise<OcrClient>) | null = null;
let problem = '';
let atHome = true;

function stored(): Results {
  const empty = noResults(navigator.userAgent);
  try {
    return { ...empty, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Results>), browser: navigator.userAgent };
  } catch {
    return empty;
  }
}

/** The page keeps the results, because a phone can stop a page that uses much memory. */
function save(): void {
  results.log = [...oldLog, ...camLogLines().filter((line) => !deletedLog.has(line))].slice(-40);
  try {
    localStorage.setItem(KEY, JSON.stringify(results));
  } catch {
    // A private window can have no storage. The results are then only on the page.
  }
}

const results = afterLoad(stored());
let oldLog = results.log;
/** The lines of the camera on this page that the user deleted with the results. */
let deletedLog = new Set<string>();
const answer = (id: string): Answer => (results.answers[id] ??= noAnswer());

/** Chrome on Android hides the model and the version in its usual text. */
async function browser(): Promise<void> {
  const data = (navigator as { userAgentData?: { getHighEntropyValues(names: string[]): Promise<Record<string, unknown>> } }).userAgentData;
  const more = await data?.getHighEntropyValues(['model', 'platform', 'platformVersion', 'fullVersionList']).catch(() => undefined);
  if (!more) return;
  const names = (more.fullVersionList as Array<{ brand: string; version: string }> | undefined)?.map((b) => `${b.brand} ${b.version}`).join(', ') ?? '';
  results.browser = `${navigator.userAgent} | ${[more.model, more.platform, more.platformVersion, names].filter(Boolean).join(' ')}`;
}

function clear(): void {
  Object.assign(results, cleared(results));
  oldLog = [];
  deletedLog = new Set(camLogLines());
  save();
}

const page = (html: string, isHome = false): void => {
  atHome = isHome;
  app.innerHTML = html;
  scrollTo(0, 0);
};
const on = (selector: string, act: (element: HTMLElement) => void): void =>
  app.querySelectorAll<HTMLElement>(selector).forEach((element) => element.addEventListener('click', () => act(element)));

function home(): void {
  page(`<h1>Home Keeper Scanner test</h1>
<p>This page has the real scan screens, the real camera and the real text reader. You need about 5 minutes, a shelf, and 3 movies, games, books or CDs.</p>
<div class="box"><b>No picture leaves this page.</b> ${start
    ? 'All files are loaded. The browser now blocks the network calls of this page, so you can also turn off the network.'
    : 'First the page loads its files. Then the browser blocks the network calls of this page.'}
Your results stay in this browser until you copy or delete them.</div>
<div class="box"><p role="status" id="load">${esc(problem || (start ? 'The page is ready.' : 'The page loads the text reader, about 10 MB.'))}</p>
<label>Your phone, for example "iPhone 15" or "Pixel 8"<input class="t" id="phone" value="${esc(results.phone)}" autocomplete="off"></label>
<div class="row"><button class="t main" id="start"${start ? '' : ' disabled'}>Start the test</button>${hasResults(results) ? '<button class="t" id="see">See the results</button><button class="t" id="clear">Delete the results</button>' : ''}</div></div>
<h2>The steps</h2><ol>${STEPS.map((s) => `<li><b>${esc(s.name)}.</b> ${esc(s.todo)}</li>`).join('')}</ol>
<h2>What this page cannot show</h2>
<ul><li><b>The Home Assistant apps.</b> They show pages in a part of their own, which can have other camera rules and less memory. Your browser can work while an app does not.</li>
<li><b>A real AI.</b> The "Pretend AI" waits ${AI_SECONDS} seconds and then gives the text that the phone read. It shows the list, and not how well an AI reads.</li>
<li><b>The search for the correct title,</b> and the save to a library.</li></ul>
<p class="muted">Version ${esc(VERSION)}. The code and the licenses are at <a href="https://github.com/prestomation/ha-home-keeper-scanner" rel="noreferrer">github.com/prestomation/ha-home-keeper-scanner</a>.</p>`, true);
  const phone = app.querySelector('#phone') as HTMLInputElement;
  phone.addEventListener('input', () => {
    results.phone = phone.value;
    save();
  });
  on('#see', summary);
  on('#clear', () => {
    if (!confirm('Delete the results of this test?')) return;
    clear();
    home();
  });
  // Go on at the first open step. If each step has a result, do the whole test again.
  if (start) on('#start', () => {
    const next = nextStep(results.answers);
    if (next < 0) {
      if (!confirm('Do the test again? This deletes the results.')) return;
      clear();
    }
    void scan(Math.max(0, next));
  });
}

async function scan(first: number): Promise<void> {
  let index = first;
  let starts = 0;
  results.open = true;
  save();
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
    // First, because a reading that ends now is not a problem.
    results.open = false;
    screen.close();
  };
  const finish = (): void => {
    close();
    summary();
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
      if (starts++) results.restarts++;
      /** The screen closed this reader, because it did not answer. */
      let silent = false;
      const client = await noted('start', () => (start as () => Promise<OcrClient>)());
      results.loadMs = client.loadMs;
      save();
      return {
        close() {
          // During the scan, the screen closes only a reader that does not answer.
          silent = results.open;
          client.close();
        },
        async read(image, options) {
          // The user can go to the next step during the reading.
          const { id } = step();
          const result = await noted('read', () => client.read(image, options), () => silent);
          answer(id).readings.push({ ms: result.ms, title: titleCandidates(result.lines)[0]?.text ?? '' });
          save();
          return result;
        },
      };
    },
  });
  /** The screen only says that the reader stopped, so keep the reason for the report. */
  const noted = async <T>(what: string, act: () => Promise<T>, silent = (): boolean => false): Promise<T> => {
    try {
      return await act();
    } catch (err) {
      if (results.open) results.problems = [...results.problems, readerProblem(what, index, err, silent())].slice(-20);
      save();
      throw err;
    }
  };
  const showStep = (): void => {
    const { name, todo, good } = step();
    text.innerHTML = `<b>${esc(name)}.</b> ${esc(todo)}<p class="muted">Good: ${esc(good)}</p>`;
    bar.innerHTML = `<b>Step ${index + 1} of ${STEPS.length}</b><div class="row"><button class="t" data-result="good">Good</button><button class="t" data-result="bad">Not good</button><button class="t" data-result="">Skip</button></div>`;
    // A double tap must not answer the next step too.
    const shown = performance.now();
    bar.querySelectorAll<HTMLElement>('[data-result]').forEach((button) => button.addEventListener('click', () => {
      if (performance.now() - shown < DOUBLE_TAP_MS) return;
      const { answers, next } = answerStep(results.answers, index, button.dataset.result as Answer['result']);
      results.answers = answers;
      save();
      if (next < 0) return finish();
      const before = reader();
      index = next;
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

function summary(): void {
  page(`<h1>The results</h1><p>Say what went wrong, if something did. Then copy the report and paste it in the chat. It has the titles that the phone read, your phone and your browser. It has no picture.</p>
<div class="box">${STEPS.map((s, i) => `<div class="item"><b>${i + 1}. ${esc(s.name)}</b><div class="row" role="group" aria-label="${esc(s.name)}">${(['good', 'bad', ''] as const)
    .map((r) => `<button class="t" data-step="${s.id}" data-set="${r}" aria-pressed="${answer(s.id).result === r}">${{ good: 'Good', bad: 'Not good', '': 'Not done' }[r]}</button>`).join('')}</div>
<label class="muted">Note<input class="t" data-note="${s.id}" value="${esc(answer(s.id).note)}" autocomplete="off"></label></div>`).join('')}</div>
<div class="row"><button class="t main" id="copy">Copy the report</button><button class="t" id="again">Back to the start</button></div>
<p role="status" id="copied"></p><textarea class="t" readonly aria-label="The report"></textarea>`);
  const text = app.querySelector('textarea') as HTMLTextAreaElement;
  const show = (): void => {
    save();
    text.value = report(results, VERSION);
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
  on('#again', home);
}

async function main(): Promise<void> {
  document.head.append(Object.assign(document.createElement('style'), { textContent: pageStyles + scanStyles }));
  save();
  if (!canReadText()) problem = 'This browser cannot read text. Use a newer browser.';
  home();
  void browser();
  if (problem) return;
  try {
    start = await loadReader();
    lockNetwork();
  } catch (err) {
    problem = `The page did not load: ${(err as Error).message}. Load it again.`;
  }
  // The user can be in the results at this time, and a text in the phone field stays.
  if (atHome) home();
}

void main();
