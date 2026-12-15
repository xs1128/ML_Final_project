"""Tests for the agy backend's sign-in handling (a fake `agy` script stands in for the CLI).

  docker compose -f docker/compose.yaml run --rm api python -m unittest tests.test_vlm_backends -v
"""
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from vlm.backends import AgyBackend

DENY = ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(*)"]


class AgyAuthTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.settings = self.tmp / "settings.json"
        self.signed_in = self.tmp / "signed-in"
        fake = self.tmp / "agy"
        # `agy login --status` exits 0 only when the marker file exists
        fake.write_text(f'#!/bin/sh\n[ "$1 $2" = "login --status" ] && [ -e "{self.signed_in}" ]\n')
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        patches = [mock.patch.object(AgyBackend, "SETTINGS", self.settings),
                   mock.patch.dict(os.environ, {"AGY_BIN": str(fake)})]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        os.environ.pop("GEMINI_API_KEY", None)

    def test_api_key_needs_no_login(self):
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "k"}):
            b = AgyBackend()
        self.assertEqual(b.auth, "api_key")
        self.assertIsNone(b.error)
        self.assertEqual(json.loads(self.settings.read_text())["modelProvider"], "gemini")

    def test_google_account_login_is_detected_without_restart(self):
        b = AgyBackend()
        self.assertEqual(b.auth, "google_account")
        self.assertIn("agy login --no-browser", b.error)
        self.assertFalse(b.ready)
        self.signed_in.touch()
        b._login = None  # skip the short cache
        self.assertIsNone(b.error)
        self.assertTrue(b.ready)

    def test_settings_merge_keeps_other_keys_and_drops_stale_provider(self):
        self.settings.write_text(json.dumps({"modelProvider": "gemini", "theme": "dark", "toolPermission": "auto"}))
        AgyBackend()
        s = json.loads(self.settings.read_text())
        self.assertNotIn("modelProvider", s)
        self.assertEqual(s["theme"], "dark")
        self.assertEqual(s["toolPermission"], "default")
        self.assertEqual(s["permissions"]["deny"], DENY)


if __name__ == "__main__":
    unittest.main()
