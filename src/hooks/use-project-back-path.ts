import { useIsReadMember } from "#/hooks/query/use-member-sign-in";
import { useProjectsNavStore } from "#/stores/projects-nav-store";

/**
 * Where a project's Back leads: the last page the user saw outside a
 * project. A read member's `/` opens their latest conversation, which can be
 * the very project conversation they are leaving, so for them Back goes to
 * Home at `/conversations` instead.
 */
export function useProjectBackPath(): string {
  const pathOutsideProject = useProjectsNavStore(
    (state) => state.pathOutsideProject,
  );
  const isReadMember = useIsReadMember();
  return isReadMember && pathOutsideProject === "/"
    ? "/conversations"
    : pathOutsideProject;
}
