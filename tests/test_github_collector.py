import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "collector_github"))
import collect  # noqa: E402
from classify import category, commands, license_class, license_from_text  # noqa: E402


class Rules(unittest.TestCase):
    def test_license(self):
        self.assertEqual([license_class(x) for x in ("MIT", "AGPL-3.0", "NOASSERTION")], ["free", "share", "check"])
        mit = "Permission is hereby granted, free of charge, to any person"
        self.assertEqual(license_from_text(mit), "free")
        self.assertEqual(license_from_text(mit + " Commons Clause"), "check")
        self.assertEqual(license_from_text("for non-commercial use"), "nc")
        self.assertEqual(license_from_text(""), "check")

    def test_commands(self):
        md = ("text pip install nope\n```bash\n$ pip install foo  # hi\ndocker run -p 1:1 \\\n  img\necho x\n"
              "git clone https://github.com/a/b/releases/x.msi\ngit clone --depth 1 https://github.com/a/b.git && cd b\n```\n")
        self.assertEqual(commands(md), ["pip install foo", "docker run -p 1:1 img",
                                        "git clone --depth 1 https://github.com/a/b.git && cd b"])

    def test_category(self):
        self.assertEqual(category("a/awesome-llm", "", []), "learn")
        self.assertEqual(category("a/x", "text-to-speech engine", ["llm"]), "voice")


class Daily(unittest.TestCase):
    def repo(self, name, stars, lic="MIT", desc="llm"):
        return {"full_name": name, "stargazers_count": stars, "license": lic and {"spdx_id": lic}, "archived": False,
                "fork": False, "description": desc, "topics": [], "language": "Go", "homepage": "javascript:1",
                "created_at": "2026-01-01T00:00:00Z", "pushed_at": "2026-12-01T00:00:00Z", "default_branch": "main"}

    def run_once(self, d, repos):
        with mock.patch.object(collect, "search", lambda q, s, p: repos), \
             mock.patch.object(collect, "fetch_readme", lambda *a: "```\nnpx foo-bar\n```\n"), \
             mock.patch.object(sys, "argv", ["x", "--quick", "--data", str(d)]):
            self.assertEqual(collect.main(), 0)
        return json.loads((d / "repos.json").read_text())

    def test_second_day(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            j = self.run_once(d, [self.repo("a/a", 100), self.repo("b/nolicense", 9, None), self.repo("c/c", 5, desc="codex jailbreak")])
            self.assertEqual([r["id"] for r in j["repos"]], ["a/a"])
            self.assertEqual((j["meta"]["newToday"], j["repos"][0]["home"]), (0, ""))
            # 하루 전으로 돌려놓고 다시 수집
            y = (dt.date.fromisoformat(j["meta"]["date"]) - dt.timedelta(days=1)).isoformat()
            (d / "stars.json").write_text(json.dumps({"a/a": [[y, 100]]}))
            (d / "first_seen.json").write_text(json.dumps({"a/a": y}))
            j = self.run_once(d, [self.repo("a/a", 130), self.repo("n/new", 50)])
            by = {r["id"]: r for r in j["repos"]}
            self.assertEqual((by["a/a"]["gain"], by["a/a"]["real"], j["meta"]["newToday"]), (30, True, 1))

    def test_failure_keeps_old_data(self):
        with tempfile.TemporaryDirectory() as t:
            def boom(*a):
                raise RuntimeError("x")
            with mock.patch.object(collect, "search", boom), mock.patch.object(sys, "argv", ["x", "--quick", "--data", t]):
                self.assertEqual(collect.main(), 1)
            self.assertFalse((Path(t) / "repos.json").exists())


if __name__ == "__main__":
    unittest.main()
