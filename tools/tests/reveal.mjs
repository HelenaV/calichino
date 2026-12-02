/** Uncover a DE→ES card if it is still waiting for a tap.
 *  Waits until the brief post-reveal pointer lock is off, so the next
 *  click can actually hit an option or the Prüfen button. */
export async function reveal(page) {
  await page.evaluate(() => {
    if (window.__calichino && typeof window.__calichino.uncover === 'function') {
      window.__calichino.uncover();
      return;
    }
    const area = document.querySelector('#cardArea.covered, .card-area.covered');
    if (area && area._uncover) area._uncover();
  });
  await page.waitForFunction(() => {
    const area = document.querySelector('#cardArea, .card-area');
    return !area || !area.classList.contains('just-revealed');
  }, { timeout: 2000 }).catch(() => {});
}
