// Disposable recipient data. The caller checks the expected synthetic header.
export function syntheticPull(path) {
  const root = "/repos/lab/sample/pulls/7";
  if (path === root)
    return {
      number: 7,
      title: "Synthetic PR",
      state: "open",
      body: "not projected",
      base: { repo: { full_name: "lab/sample" }, sha: "b".repeat(40) },
      head: { sha: "a".repeat(64) },
      changed_files: 101,
    };
  for (const page of [1, 2]) {
    if (path === root + "/files?per_page=100&page=" + page)
      return Array.from({ length: page === 1 ? 100 : 1 }, (_, i) => ({
        filename: "src/file-" + (100 * (page - 1) + i),
        sha: "c".repeat(40),
        status: "modified",
        additions: 1,
        deletions: 0,
        patch: "not projected",
      }));
  }
  return null;
}
