import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeRegistration,
  githubMetadata,
  hostMetadata,
  isMemberHost,
  type Registration,
} from "#/api/member-github";

const f = vi.hoisted(() => ({
  listSecrets: vi.fn(),
  upsertSecret: vi.fn(),
  deleteSecret: vi.fn(),
  request: vi.fn(),
}));
vi.mock("@openhands/typescript-client/clients", () => ({
  SettingsClient: class {
    listSecrets = f.listSecrets;
    upsertSecret = f.upsertSecret;
    deleteSecret = f.deleteSecret;
  },
}));
vi.mock("#/api/backend-registry/active-store", () => ({
  getActiveBackend: () => ({
    backend: { kind: "local", host: location.origin, apiKey: "" },
  }),
}));
vi.mock("#/api/agent-server-client-options", () => ({
  getAgentServerClientOptions: () => ({ host: location.origin }),
}));

const metadata: Registration = {
  host: "api.github.com",
  repository: "lab/sample",
  version: null,
};
const installed = { ...metadata, version: "a".repeat(43) };
const reference = "gate:v1:GITHUB_TOKEN:" + "c".repeat(43);
const slot = { name: "GITHUB_TOKEN", scope: "gate:v1" };
const fixture = "fixture-token-test";

describe("member GitHub settings", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", f.request);
    vi.stubGlobal("isSecureContext", true);
    f.listSecrets.mockResolvedValue({ secrets: [] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });
  it("distinguishes a disabled route from unavailable ownership", async () => {
    f.request
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ ...metadata, version: "" }));
    expect(await githubMetadata()).toBeNull();
    await expect(githubMetadata()).rejects.toThrow();
    await expect(githubMetadata()).rejects.toThrow();
  });
  it("sends only the named reference through the SDK for an approved host", async () => {
    const name = "OH_HOST_REPORTS";
    const grant = {
      name,
      host: "reports.example.test",
      path: "/v1/status",
      version: null,
    };
    const ref = "gate:v1:" + name + ":" + "a".repeat(43);
    f.request
      .mockResolvedValueOnce(
        Response.json({ grants: [{ ...grant, extra: "unused" }] }),
      )
      .mockResolvedValueOnce(Response.json({ reference: ref }));
    expect(await hostMetadata()).toEqual([grant]);
    f.listSecrets
      .mockResolvedValueOnce({ secrets: [] })
      .mockResolvedValueOnce({ secrets: [{ name, scope: "gate:v1" }] });
    await changeRegistration(grant, fixture);
    expect(f.request).toHaveBeenLastCalledWith(
      "/auth/protected-hosts",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: JSON.stringify({ ...grant, token: fixture }),
      }),
    );
    expect(f.upsertSecret).toHaveBeenCalledExactlyOnceWith({
      name,
      value: ref,
      description: grant.host,
    });
  });
  it("is restricted to the secure local member host", () => {
    const backend = {
      id: "a",
      name: "a",
      kind: "local" as const,
      host: location.origin,
      apiKey: "",
    };
    expect(isMemberHost(backend)).toBe(true);
    expect(isMemberHost({ ...backend, host: "https://example.invalid" })).toBe(
      false,
    );
    expect(isMemberHost({ ...backend, kind: "cloud" })).toBe(false);
    expect(isMemberHost({ ...backend, apiKey: "fixture" })).toBe(false);
    expect(isMemberHost({ ...backend, marsSessionId: "mars" })).toBe(false);
  });
  it("uses the reference alone in Settings and never caches extra metadata", async () => {
    f.request
      .mockResolvedValueOnce(Response.json({ ...metadata, other: "ignore" }))
      .mockResolvedValueOnce(Response.json({ reference }));
    expect(await githubMetadata()).toEqual(metadata);
    f.listSecrets
      .mockResolvedValueOnce({ secrets: [] })
      .mockResolvedValueOnce({ secrets: [slot] });
    await changeRegistration(metadata, fixture);
    expect(f.request).toHaveBeenLastCalledWith(
      "/auth/protected-github",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        mode: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ ...metadata, token: fixture }),
      }),
    );
    expect(f.upsertSecret).toHaveBeenCalledExactlyOnceWith({
      name: slot.name,
      value: reference,
      description: metadata.repository,
    });
  });
  it("does not adopt an occupied slot or write after a failed lookup", async () => {
    f.listSecrets
      .mockResolvedValueOnce({ secrets: [slot] })
      .mockResolvedValueOnce({ secrets: [{ name: slot.name }] })
      .mockRejectedValueOnce(Error());
    await expect(changeRegistration(metadata, fixture)).rejects.toThrow();
    await expect(changeRegistration(installed, fixture)).rejects.toThrow();
    await expect(changeRegistration(installed, fixture)).rejects.toThrow();
    expect(f.request).not.toHaveBeenCalled();
  });
  it("does not retry or pass an error response to settings", async () => {
    f.request
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ reference: fixture }));
    await expect(changeRegistration(metadata, fixture)).rejects.toThrow();
    await expect(changeRegistration(metadata, fixture)).rejects.toThrow();
    expect(f.request).toHaveBeenCalledTimes(2);
    expect(f.upsertSecret).not.toHaveBeenCalled();
  });
  it("reports a partial link failure without submitting a plaintext fallback", async () => {
    f.request.mockResolvedValueOnce(Response.json({ reference }));
    f.upsertSecret.mockRejectedValueOnce(Error());
    await expect(changeRegistration(metadata, fixture)).rejects.toThrow();
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(f.upsertSecret).toHaveBeenCalledTimes(1);
    expect(f.upsertSecret.mock.calls[0][0].value).toBe(reference);
  });
  it("revokes before unlinking, leaves an ordinary row untouched and reports partial deletion", async () => {
    f.request
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValue(new Response(null, { status: 204 }));
    f.listSecrets
      .mockResolvedValueOnce({ secrets: [{ name: slot.name }] })
      .mockRejectedValueOnce(Error())
      .mockResolvedValueOnce({ secrets: [slot] });
    await expect(changeRegistration(installed, null)).rejects.toThrow();
    expect(f.listSecrets).not.toHaveBeenCalled();
    await changeRegistration(installed, null);
    expect(f.deleteSecret).not.toHaveBeenCalled();
    await expect(changeRegistration(installed, null)).rejects.toThrow();
    await changeRegistration(installed, null);
    expect(f.deleteSecret).toHaveBeenCalledExactlyOnceWith(slot.name);
  });
});
