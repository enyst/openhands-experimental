import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  changeGitHub,
  githubHeader,
  githubMetadata,
  githubSlot,
  isMemberHost,
  type Registration,
} from "#/api/member-github";
import { GATE_SCOPE } from "#/api/protected-secret";
import type { CustomSecretWithoutValue } from "#/api/secrets-service.types";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { I18nKey } from "#/i18n/declaration";
import { formControlSettingsFieldClassName } from "#/utils/form-control-classes";
import { ConfirmationModal } from "#/components/shared/modals/confirmation-modal";
import { BrandButton } from "../brand-button";

export function useGitHubRegistration() {
  const { backend } = useActiveBackend();
  const enabled = isMemberHost(backend);
  const query = useQuery({
    queryKey: ["protected-github", backend.id, backend.connectionRevision],
    enabled,
    retry: false,
    gcTime: 0,
    queryFn: githubMetadata,
    refetchOnWindowFocus: false,
  });
  return {
    registration: enabled ? query.data : null,
    unavailable: enabled && query.isError,
    checking: enabled && (query.isPending || query.isFetching),
  };
}

export function GitHubToken({
  registration,
  existing,
  unavailable,
  pending,
  setPending,
}: {
  registration?: Registration | null;
  existing?: CustomSecretWithoutValue;
  unavailable: boolean;
  pending: boolean;
  setPending: (pending: boolean) => void;
}) {
  const { t } = useTranslation("openhands");
  const client = useQueryClient();
  const field = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  const [failed, setFailed] = useState(false);
  const installed = !!registration?.version;
  const occupied = !!existing && (!installed || existing.scope !== GATE_SCOPE);
  const error = (
    <p role="alert" className="text-sm text-feedback-error">
      {t(I18nKey.SECRETS$GITHUB_FAILURE)}
    </p>
  );
  if (!registration) return failed || unavailable ? error : null;

  const submit = async (remove: boolean) => {
    if (pending) return;
    const token = remove ? null : field.current?.value;
    if (token === undefined || token === "") return;
    if (field.current) field.current.value = "";
    setMode(null);
    setPending(true);
    setFailed(false);
    try {
      await changeGitHub(registration, token);
    } catch {
      setFailed(true);
    } finally {
      await Promise.all(
        ["protected-github", "secrets", "secrets-search"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      setPending(false);
    }
  };
  return (
    <section
      aria-label={t(I18nKey.SECRETS$GITHUB_TITLE)}
      data-testid="protected-github"
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheck aria-hidden className="size-4" />
          {t(I18nKey.SECRETS$GITHUB_TITLE)}
        </h3>
        {mode !== "edit" && (
          <div className="flex flex-wrap gap-2">
            {installed && (
              <BrandButton
                type="button"
                testId="protected-delete"
                variant="ghost-danger"
                isDisabled={pending || unavailable}
                onClick={() => setMode("delete")}
              >
                {t(I18nKey.BUTTON$DELETE)}
              </BrandButton>
            )}
            {!occupied && (
              <BrandButton
                type="button"
                testId="protected-open"
                variant="secondary"
                isDisabled={pending || unavailable}
                onClick={() => setMode("edit")}
              >
                {installed
                  ? t(I18nKey.BUTTON$EDIT)
                  : t(I18nKey.SECRETS$ADD_SECRET)}
              </BrandButton>
            )}
          </div>
        )}
      </div>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          {t(I18nKey.BACKEND$HOST_LABEL)}
          <div className="font-mono">{registration.host}</div>
        </div>
        <div>
          {t(I18nKey.CONVERSATION$REPOSITORY)}
          <div className="break-all font-mono">{registration.repository}</div>
        </div>
      </div>
      <p className="text-sm text-tertiary-light">
        {t(I18nKey.SECRETS$GITHUB_SCOPE)}
      </p>
      {occupied && (
        <p role="status">
          {githubSlot} · {t(I18nKey.SECRETS$SECRET_ALREADY_EXISTS)}
        </p>
      )}
      {mode === "edit" && !occupied && (
        <form
          className="flex flex-col gap-3"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <p className="text-sm">
            {t(I18nKey.SETTINGS$MCP_AUTH_MODE_HEADER)}{" "}
            <code>{githubHeader}</code>
          </p>
          <label className="flex flex-col gap-1 text-sm">
            {githubSlot}
            <input
              ref={field}
              className={formControlSettingsFieldClassName}
              type="password"
              data-testid="protected-token"
              autoComplete="new-password"
              spellCheck={false}
              required
              minLength={12}
              maxLength={512}
              pattern="[A-Za-z0-9._~\-]{12,512}"
              dir="ltr"
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <BrandButton
              type="button"
              variant="secondary"
              onClick={() => setMode(null)}
            >
              {t(I18nKey.BUTTON$CANCEL)}
            </BrandButton>
            <BrandButton
              type="submit"
              variant="primary"
              testId="protected-save"
              isDisabled={pending || unavailable}
            >
              {installed
                ? t(I18nKey.BUTTON$SAVE)
                : t(I18nKey.SECRETS$ADD_SECRET)}
            </BrandButton>
          </div>
        </form>
      )}
      {mode === "delete" && (
        <ConfirmationModal
          text={t(I18nKey.SECRETS$CONFIRM_DELETE_KEY)}
          onConfirm={() => void submit(true)}
          onCancel={() => setMode(null)}
        />
      )}
      {(failed || unavailable || (installed && !existing && !pending)) && error}
    </section>
  );
}
