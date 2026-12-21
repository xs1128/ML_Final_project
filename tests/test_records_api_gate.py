"""Server-side observation records are off unless RECORDS_API is set (records stay on each device).

  docker compose -f docker/compose.yaml run --rm api python -m unittest tests.test_records_api_gate -v
"""
import os
import unittest
from unittest import mock

from fastapi import HTTPException

from app.main import _records_api_enabled


class RecordsApiGateTests(unittest.TestCase):
    def test_off_by_default(self):
        for value in (None, "", "0", "false", "no"):
            env = {} if value is None else {"RECORDS_API": value}
            with mock.patch.dict(os.environ, env, clear=False):
                if value is None:
                    os.environ.pop("RECORDS_API", None)
                with self.assertRaises(HTTPException) as cm:
                    _records_api_enabled()
                self.assertEqual(cm.exception.status_code, 404)

    def test_on_when_enabled(self):
        for value in ("1", "true", "YES", "on"):
            with mock.patch.dict(os.environ, {"RECORDS_API": value}):
                self.assertIsNone(_records_api_enabled())


if __name__ == "__main__":
    unittest.main()
