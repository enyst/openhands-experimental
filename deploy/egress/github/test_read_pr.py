import unittest

from read_pr import snapshot


class Snapshot(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.pr = {
            "base": {"sha": "b" * 40, "repo": {"full_name": "lab/sample"}},
            "head": {"sha": "a" * 64},
            "number": 7, "changed_files": 101,
        }

    def get(self, path):
        self.calls.append(path)
        if path.endswith("/7"):
            return dict(self.pr)
        if path.endswith("page=1"):
            return [{"filename": str(i)} for i in range(100)]
        return [{"filename": "last"}]

    def test_complete(self):
        result = snapshot(self.get, "lab/sample", "7")
        self.assertEqual(len(result["files"]), 101)
        self.assertEqual(result["pr"]["head"]["sha"], "a" * 64)
        root = "/repos/lab/sample/pulls/7"
        self.assertEqual(self.calls, [
            root, root + "/files?per_page=100&page=1",
            root + "/files?per_page=100&page=2", root,
        ])

    def test_incomplete(self):
        for batch in ([], [{"filename": "1"}]):
            with self.assertRaises(ValueError):
                snapshot(lambda path: batch if path.endswith("page=2") else self.get(path),
                         "lab/sample", "7")
        self.pr["changed_files"] = 3001
        with self.assertRaises(ValueError):
            snapshot(self.get, "lab/sample", "7")

    def test_changed(self):
        def moving(path):
            result = self.get(path)
            if path.endswith("page=2"):
                self.pr["head"] = {"sha": "c" * 40}
            return result

        with self.assertRaises(ValueError):
            snapshot(moving, "lab/sample", "7")


if __name__ == "__main__":
    unittest.main()
