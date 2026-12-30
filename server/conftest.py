"""Archived operation fixtures remain testable outside the public runtime.

The production Docker's top-level module copy never includes retired_vnext.
Historical operation-gateway unit tests explicitly get their old dependency
path from pytest; recovery of real archive data must use the historical SHA on
a disposable copy.
"""
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "retired_vnext"))
