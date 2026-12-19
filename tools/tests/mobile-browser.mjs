import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import puppeteer from 'puppeteer-core';

export async function withMobileBrowser(run) {
  const server = spawn('python3', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1'], {
    cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit']
  });
  let browser;
  try {
    const [banner] = await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(([code]) => { throw new Error(`HTTP server stopped with code ${code}`); })
    ]);
    const port = /port (\d+)/.exec(String(banner))[1];
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME || '/usr/bin/google-chrome',
      headless: 'new', args: ['--no-sandbox']
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({ width: 375, height: 667, isMobile: true, hasTouch: true });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await run(page, `http://127.0.0.1:${port}/index.html`);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.kill();
  }
}

export const waitForApp = page => page.waitForFunction(() =>
  window.__calichino?.cards.length && document.querySelector('#footer').textContent);

export async function assertMobileFit(page, selector) {
  const box = await page.$eval(selector, screen => {
    const visible = [...screen.querySelectorAll('*')].filter(el => el.getClientRects().length);
    const controls = visible.filter(el => el.matches('button, .card, .answer'));
    const blue = [screen, ...visible].flatMap(el => {
      const style = getComputedStyle(el);
      return [style.color, style.background, style.borderColor, style.outlineColor, style.boxShadow];
    }).flatMap(color => [...color.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, [^)]+)?\)/g)])
      .filter(([, r, g, b]) => +b > +r + 20 && +b >= +g - 5)
      .map(match => match[0]);
    return {
      width: innerWidth, height: innerHeight,
      pageOverflow: document.scrollingElement.scrollHeight - innerHeight,
      screenOverflow: screen.scrollHeight - screen.clientHeight,
      contentOverflow: controls.some(el => el.getBoundingClientRect().bottom > innerHeight ||
        (el.matches('.card, .answer') && el.scrollHeight > el.clientHeight)),
      blue
    };
  });
  assert.deepEqual(box, {
    width: 375, height: 667, pageOverflow: 0, screenOverflow: 0, contentOverflow: false, blue: []
  }, `${selector} fits at 375×667 and uses warm colors`);
}
