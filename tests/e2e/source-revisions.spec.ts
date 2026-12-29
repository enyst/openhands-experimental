import { expect, test } from "@playwright/test";
import defaults from "../../config/defaults.json" with { type: "json" };

const running = "a".repeat(64);
const pin = defaults.agentServerSource.ref;

for (const width of [1366, 390]) {
  for (const state of ["same", "newer", "unknown", "diverged"]) {
    test(`Experimental source revisions • ${state} • ${width}`, async ({
      page,
    }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript(() => {
        localStorage.setItem("analytics-consent", "false");
        localStorage.setItem("openhands-telemetry-consent", "denied");
        localStorage.setItem("openhands-telemetry-first-use", "true");
        localStorage.setItem("openhands-onboarded", "1");
        localStorage.setItem(
          "openhands-backends",
          JSON.stringify([
            {
              id: "default-local",
              name: "Local",
              host: location.origin,
              kind: "local",
              apiKey: "",
            },
          ]),
        );
        localStorage.setItem(
          "openhands-active-backend",
          JSON.stringify({ backendId: "default-local", orgId: null }),
        );
      });
      await page.route(/posthog|z\.openhands\.dev/, (route) => route.abort());
      // MSW owns the application's service worker. Stub public GitHub reads
      // before they reach it, leaving the typed server client intact.
      await page.addInitScript(
        ({ state, running, pin }) => {
          Object.defineProperty(window, "__CANVAS_REVISION__", {
            get: () => running,
            set: () => {},
          });
          const realFetch = window.fetch;
          const commit = (sha: string, message: string) => ({
            sha,
            commit: { message },
          });
          window.fetch = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            if (!url.startsWith("https://api.github.com/repos/enyst/"))
              return realFetch(input, init);

            const server = url.includes("openhands-agent-server");
            if (!server && state === "unknown")
              return new Response(null, { status: 503 });
            const base = server ? pin : running;
            const main = server
              ? "c".repeat(64)
              : state === "same"
                ? running
                : "b".repeat(64);
            const diverged = !server && state === "diverged";
            return Response.json(
              url.endsWith("commits/main")
                ? commit(
                    main,
                    server
                      ? "Server changes"
                      : "Merge pull request #42 from enyst/ui\n\nCanvas improvements",
                  )
                : {
                    status: diverged ? "diverged" : "ahead",
                    ahead_by: 1,
                    behind_by: diverged ? 1 : 0,
                    base_commit: commit(base, "Running build"),
                    merge_base_commit: { sha: base },
                  },
            );
          };
        },
        { state, running, pin },
      );
      await page.goto("/");
      const consent = page.getByTestId("telemetry-consent-form");
      await expect(consent).toBeVisible({ timeout: 30000 });
      await consent.getByRole("checkbox").uncheck();
      await consent.getByTestId("confirm-telemetry-preferences").click();
      if (width < 600)
        await page.getByTestId("sidebar-mobile-menu-toggle").click();
      const tile = page
        .getByTestId("agent-canvas-version-tile")
        .filter({ visible: true });
      const modal = page.getByTestId("agent-canvas-update-modal");
      if (state === "newer") {
        await expect(tile).toHaveText(
          "Agent CanvasOutdatedCanvas improvements",
        );
        await tile.click();
        await expect(
          modal.getByRole("link", { name: "Canvas improvements", exact: true }),
        ).toHaveAttribute(
          "href",
          `https://github.com/enyst/openhands-experimental/commit/${"b".repeat(64)}`,
        );
        await page.getByTestId("close-agent-canvas-update-modal").click();
      } else await expect(tile).toHaveCount(0);
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      const card = page
        .getByTestId("agent-canvas-update-toggle")
        .filter({ visible: true });
      await expect(card).not.toContainText(/[a-f0-9]{10}/);
      if (state === "newer")
        await expect(card).toHaveText(
          "Agent CanvasOutdatedCanvas improvements",
        );
      if (state === "same") await expect(card).toContainText("Up to date");
      await card.click();
      await expect(modal).toContainText("Server main is newer");
      await expect(modal).not.toContainText(/[a-f0-9]{10}/);
      await expect(
        modal.getByRole("link", { name: "Server changes", exact: true }),
      ).toHaveAttribute(
        "href",
        `https://github.com/enyst/openhands-agent-server/commit/${"c".repeat(64)}`,
      );
      await expect(modal.locator(`a[href$="/${pin}"]`)).toHaveCount(2);
      if (state === "unknown" || state === "diverged") {
        await expect(modal).toContainText("Unable to check");
        await expect(card.getByTestId("agent-canvas-update-badge")).toHaveCount(
          0,
        );
      }
      await expect(modal.locator(`a[href$="/${running}"]`)).toBeVisible();
      expect(
        await modal.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.getBoundingClientRect().right <= innerWidth,
        ),
      ).toBe(true);
    });
  }
}
