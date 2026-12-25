"""python3 -B plugins/openai-image/test/test_image.py — no network, no Keychain."""

import base64
import contextlib
import io
import json
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parents[1] / "skills/openai-image/scripts"))
import image

KEY = "sk-proj-" + "a1B2_-" * 6


class ImageTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.sent = []

    def run_cli(self, *argv, count=1, error=None):
        usage = {"output_tokens": 1000, "input_tokens_details": {"text_tokens": 100, "image_tokens": 0}}
        reply = {"data": [{"b64_json": base64.b64encode(b"img%d" % i).decode()} for i in range(count)], "usage": usage}

        def urlopen(request, timeout):
            self.sent.append(request)
            if error:
                raise error
            return io.BytesIO(json.dumps(reply).encode())

        out = io.StringIO()
        with mock.patch.object(image, "read_key", return_value=KEY), \
                mock.patch("urllib.request.urlopen", urlopen), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = image.main([str(a) for a in argv])
        self.assertNotIn(KEY, out.getvalue())
        return code, out.getvalue()

    def test_generate_writes_files_and_reports_cost(self):
        code, out = self.run_cli("generate", "--prompt", "um gato", "--n", 2, "--out", self.dir / "g.png", count=2)
        self.assertEqual(code, 0, out)
        self.assertEqual((self.dir / "g-1.png").read_bytes(), b"img0")
        self.assertEqual((self.dir / "g-2.png").read_bytes(), b"img1")
        self.assertIn("US$ 0.087", out)
        self.assertIn("US$ 0.0305", out)
        body = json.loads(self.sent[0].data)
        self.assertEqual((body["prompt"], body["output_format"], body["n"]), ("um gato", "png", 2))
        self.assertTrue(self.sent[0].full_url.endswith("/images/generations"))

    def test_dry_run_sends_nothing(self):
        code, out = self.run_cli("generate", "--prompt", "x", "--out", self.dir / "x.webp", "--dry-run")
        self.assertEqual((code, self.sent, list(self.dir.iterdir())), (0, [], []))
        self.assertIn("US$ 0.043", out)

    def test_edit_sends_images_and_mask_without_their_names(self):
        for name in ("segredo.png", "b.png", "mask.png"):
            (self.dir / name).write_bytes(name.encode())
        code, out = self.run_cli("edit", "--image", self.dir / "segredo.png", "--image", self.dir / "b.png",
                                 "--mask", self.dir / "mask.png", "--prompt", "céu azul", "--out", self.dir / "o.jpg")
        self.assertEqual(code, 0, out)
        body = self.sent[0].data
        self.assertTrue(self.sent[0].full_url.endswith("/images/edits"))
        self.assertEqual(body.count(b'name="image[]"'), 2)
        self.assertEqual(body.count(b'name="mask"'), 1)
        self.assertIn("céu azul".encode(), body)
        self.assertNotIn(b'filename="segredo.png"', body)

    def test_never_overwrites(self):
        (self.dir / "a.png").write_bytes(b"old")
        code, _ = self.run_cli("generate", "--prompt", "x", "--out", self.dir / "a.png")
        self.assertEqual((code, self.sent, (self.dir / "a.png").read_bytes()), (1, [], b"old"))

    def test_rejects_bad_options_before_calling(self):
        for extra in (["--size", "1000x1000"], ["--size", "3840x1024"], ["--size", "512x512"], ["--n", 11]):
            code, _ = self.run_cli("generate", "--prompt", "x", "--out", self.dir / "a.png", *extra)
            self.assertEqual(code, 1, extra)
        code, _ = self.run_cli("generate", "--prompt", "x", "--out", self.dir / "a.jpg", "--background", "transparent")
        self.assertEqual((code, self.sent), (1, []))

    def test_errors(self):
        def http(status, body):
            return urllib.error.HTTPError("u", status, "r", {"x-request-id": "req_1"}, io.BytesIO(body))

        args = ("generate", "--prompt", "x", "--out", self.dir / "a.png")
        code, out = self.run_cli(*args, error=http(401, b'{"error":{"message":"Incorrect key sk-pr*tail"}}'))
        self.assertEqual(code, 1)
        self.assertNotIn("tail", out)
        code, out = self.run_cli(*args, error=http(400, b'{"error":{"code":"moderation_blocked","message":"no"}}'))
        self.assertIn("moderation_blocked: no [req_1]", out)

    def test_parse_key(self):
        for text in (f"# t\n\nOPENAI_API_KEY={KEY}\n", f'OPENAI_API_KEY = "{KEY}"', f"x\n{KEY}\n"):
            self.assertEqual(image.parse_key(text), KEY)
        with self.assertRaises(image.Failure):
            image.parse_key("OPENAI_API_KEY=\n")


if __name__ == "__main__":
    unittest.main()
