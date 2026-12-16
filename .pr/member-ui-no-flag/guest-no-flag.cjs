const { chromium } = require('playwright');
(async () => {
  const B = process.argv[2];
  const browser = await chromium.launch({ executablePath: process.env.CONTROL_OPENHANDS_BROWSER });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  // Act like the Linode: pages served without --auth-required.
  await ctx.addInitScript(() => {
    Object.defineProperty(window, '__AGENT_CANVAS_AUTH_REQUIRED__', { value: false, writable: false, configurable: false });
  });
  const page = await ctx.newPage();
  await page.goto(B + '/');
  await page.getByRole('button', { name: 'Look around as guest' }).click();
  await page.waitForTimeout(6000);
  const ids = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-testid]')].map(e => e.dataset.testid))]);
  const pick = ['first-run-onboarding-screen','onboarding-modal','telemetry-consent-form','home-screen','sidebar-onboarding-checklist','read-only-member-banner'];
  console.log('flag', await page.evaluate(() => window.__AGENT_CANVAS_AUTH_REQUIRED__), 'url', page.url());
  console.log('root', pick.filter(p => ids.includes(p)));
  await page.goto(B + '/conversations');
  await page.waitForTimeout(4000);
  const ids2 = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-testid]')].map(e => e.dataset.testid))]);
  console.log('/conversations', pick.filter(p => ids2.includes(p)));
  console.log('refused', await page.locator('[data-testid=member-refused-screen]').first().innerText({timeout:2000}).catch(() => null));
  console.log('banner', await page.locator('[data-testid=read-only-member-banner]').first().innerText().catch(() => null));
  await page.screenshot({ path: process.argv[3] });
  await browser.close();
})();
