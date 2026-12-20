// Maintainer tool: refreshes the screenshots and live demo used by the README and the
// landing page from the real output of `npm run demo`. Needs a Chromium binary:
//   CHROME_PATH=/path/to/chrome node scripts/screenshots.mjs
// Everything shown is genuine flakelens output; nothing is drawn by hand.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const demo = join(root, 'demo-output');
const assets = join(root, 'site', 'assets');
const chrome = process.env.CHROME_PATH;

if (!existsSync(join(demo, 'history.json'))) {
  console.error('Run `npm run demo` first.');
  process.exit(1);
}
if (!chrome || !existsSync(chrome)) {
  console.error('Set CHROME_PATH to a Chrome or Chromium executable.');
  process.exit(1);
}

mkdirSync(assets, { recursive: true });
mkdirSync(join(root, 'site', 'demo'), { recursive: true });
copyFileSync(join(demo, 'report.html'), join(root, 'site', 'demo', 'report.html'));

function colored(args) {
  try {
    return execFileSync(process.execPath, [join(root, 'dist', 'cli.js'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: '', GITHUB_ACTIONS: '', CI: '' },
    });
  } catch (error) {
    return error.stdout; // triage exits 1 on purpose in the demo
  }
}

const COLORS = { 31: '#ff7b72', 32: '#7ee787', 33: '#e3b341', 35: '#d2a8ff', 36: '#79c0ff' };
// eslint-disable-next-line no-control-regex -- matching terminal colour codes is the point
const SGR = /\u001b\[(\d+)m/g;

function ansiToHtml(text) {
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  let open = 0;
  const html = escaped.replace(SGR, (_, code) => {
    const n = Number(code);
    if (n === 39 || n === 22) {
      if (open === 0) return '';
      open -= 1;
      return '</span>';
    }
    open += 1;
    if (n === 1) return '<span style="font-weight:700;color:#f0f6fc">';
    if (n === 2) return '<span style="color:#8b949e">';
    return `<span style="color:${COLORS[n] ?? 'inherit'}">`;
  });
  return html + '</span>'.repeat(open);
}

function terminalPage(command, output) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#0d1117;font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#c9d1d9}
.win{margin:0;padding:18px 22px}.bar{display:flex;gap:7px;margin-bottom:14px}.bar i{width:11px;height:11px;border-radius:50%;background:#30363d;display:block}
pre{margin:0;white-space:pre-wrap}.prompt{color:#7ee787}</style></head><body><div class="win"><div class="bar"><i></i><i></i><i></i></div>
<pre><span class="prompt">$</span> ${command}\n${ansiToHtml(output)}</pre></div></body></html>`;
}

const history = join(demo, 'history.json');
const pages = [
  [
    'terminal-report',
    'npx flakelens report',
    colored(['report', '--history', history]),
    '1100,940',
  ],
  [
    'terminal-triage',
    'npx flakelens triage reports/pull-request.xml',
    colored([
      'triage',
      join(demo, 'reports', 'pull-request.xml'),
      '--history',
      history,
      '--no-git',
    ]),
    '1100,430',
  ],
];

for (const [name, command, output, size] of pages) {
  const page = join(demo, `${name}.html`);
  writeFileSync(page, terminalPage(command, output));
  shoot(page, join(assets, `${name}.png`), size);
}
shoot(join(demo, 'report.html'), join(assets, 'html-report.png'), '1280,1180');

function shoot(page, target, size) {
  execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${size}`,
    `--screenshot=${target}`,
    pathToFileURL(page).href,
  ]);
  console.log(`wrote ${target}`);
}
