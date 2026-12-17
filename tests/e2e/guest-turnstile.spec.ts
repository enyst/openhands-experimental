import { createServer } from "node:http";
import { test, expect } from "@playwright/test";
import { createCanvasAuth, resolveAuthConfig } from "../../auth/index.mjs";
import { createMemoryStore } from "../../scripts/mars-secret-store.mjs";

test("F33.guest loads the challenge on demand and resets its widget before retry", async ({
  page,
}, testInfo) => {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  const env = {
    OH_CANVAS_TURNSTILE_SITE_KEY: "public-fixture",
    OH_CANVAS_GITHUB_CLIENT_ID: "github-fixture",
  };
  const keyring = createMemoryStore();
  keyring.write("canvas-auth-turnstile-secret", "server-fixture");
  keyring.write("canvas-auth-github-client-secret", "oauth-fixture");
  let attempts = 0;
  const auth = createCanvasAuth({
    env,
    config: resolveAuthConfig({ env, host: "127.0.0.1", port }),
    keyring,
    secretStore: createMemoryStore(),
    storeFile: ":memory:",
    fetchImpl: async (url, init) => {
      if (
        String(url) !==
        "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      )
        throw new Error("Unexpected request");
      attempts++;
      if (attempts === 1) return new Response(null, { status: 503 });
      return Response.json({
        success:
          new URLSearchParams(String(init?.body)).get("response") ===
          "guest-public-fixture-2",
        hostname: "127.0.0.1",
        action: "guest",
      });
    },
  });
  server.on("request", (req, res) => {
    if (!auth.handleHttp(req, res) && !auth.guardPage(req, res))
      res.end("Members");
  });
  try {
    auth.store.updateMember("guest", { role: "read", status: "active" });
    let loads = 0;
    await page.route("https://challenges.cloudflare.com/**", async (route) => {
      loads++;
      if (loads === 1) return route.abort();
      await route.fulfill({
        contentType: "application/javascript",
        body: `
        let count = 0;
        let challenge;
        window.turnstile = {
          render(box, options) {
            const button = document.createElement('button');
            button.hidden = true;
            button.textContent = 'Complete test challenge';
            button.onclick = () => {
              button.disabled = true;
              options.callback([options.action, options.sitekey, ++count].join('-'));
            };
            box.appendChild(button);
            challenge = button;
            return "guest-widget";
          },
          execute() { challenge.hidden = false; },
          reset(id) {
            if (id !== "guest-widget") throw new Error("Wrong widget");
            challenge.hidden = true;
            challenge.disabled = false;
          },
          remove() { challenge.remove(); }
        };`,
      });
    });
    const origin = `http://127.0.0.1:${port}`;
    await page.goto(origin + "/settings/members");
    const guest = page.getByRole("button", { name: "Look around as guest" });
    const solve = page.getByRole("button", { name: "Complete test challenge" });
    await expect(guest).toBeVisible();
    expect(loads).toBe(0);
    expect(await page.content()).not.toContain("server-fixture");
    await guest.click();
    await expect(page.getByText("Sign-in failed. Try again.")).toBeVisible();
    await guest.click();
    await expect(solve).toBeVisible();
    expect(attempts).toBe(0);
    await expect(
      page.getByRole("button", { name: "Sign in with GitHub" }),
    ).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath("challenge.png") });
    await solve.click();
    await expect(page.getByText("Sign-in failed. Try again.")).toBeVisible();
    await expect(guest).toBeEnabled();
    await expect(solve).toBeHidden();
    await expect(page.getByText("Complete test challenge")).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath("retry.png") });
    await guest.click();
    await solve.click();
    await expect(page).toHaveURL(origin + "/settings/members");
    expect(
      await (await page.request.get(origin + "/auth/me")).json(),
    ).toMatchObject({
      member: { is_guest: true, role: "read" },
    });
  } finally {
    server.closeAllConnections();
    server.close();
    auth.dispose();
  }
});
