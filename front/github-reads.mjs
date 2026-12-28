// The credential's repository and the operator's deployment scope must agree.
// Deliberately accept a small canonical subset of GitHub's REST surface.
export function validRepository(name) {
  return (
    typeof name === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(
      name,
    )
  );
}

export function githubRead(repository, path) {
  if (!validRepository(repository)) return;
  const prefix = "/repos/" + repository + "/pulls/";
  if (!path.startsWith(prefix)) return;
  const match =
    /^([1-9]\d{0,9})(?:\/files\?per_page=100&page=([1-9]|[12]\d|30))?$/.exec(
      path.slice(prefix.length),
    );
  if (!match) return;
  const [, number, page] = match;
  return {
    host: "api.github.com",
    method: "GET",
    path,
    route: path,
    project: page
      ? projectFiles
      : (pr) => {
          if (
            pr?.base?.repo?.full_name !== repository ||
            pr.number !== Number(number) ||
            !oid(pr.head?.sha) ||
            !oid(pr.base?.sha) ||
            !Number.isSafeInteger(pr.changed_files) ||
            pr.changed_files < 0 ||
            !["open", "closed"].includes(pr.state) ||
            typeof pr.title !== "string"
          )
            throw Error("Unexpected PR metadata");
          return {
            number: pr.number,
            title: pr.title,
            state: pr.state,
            head: { sha: pr.head.sha },
            base: { sha: pr.base.sha, repo: { full_name: repository } },
            changed_files: pr.changed_files,
          };
        },
  };
}

const oid = (value) =>
  typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

function projectFiles(files) {
  if (!Array.isArray(files) || files.length > 100)
    throw Error("Unexpected files");
  return files.map(
    ({ filename, previous_filename, status, sha, additions, deletions }) => {
      if (
        typeof filename !== "string" ||
        !filename ||
        (previous_filename !== undefined &&
          typeof previous_filename !== "string") ||
        typeof status !== "string" ||
        !oid(sha) ||
        !Number.isSafeInteger(additions) ||
        !Number.isSafeInteger(deletions)
      )
        throw Error("Unexpected change");
      return { filename, previous_filename, status, sha, additions, deletions };
    },
  );
}
