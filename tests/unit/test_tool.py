"""Everything the setup can read or change in Home Assistant is for administrators only."""

from __future__ import annotations

import ast
from pathlib import Path

TOOL = Path(__file__).parents[2] / "custom_components/lg_laundry/tool.py"


def test_admins_only():
    methods = [
        (view.name, method)
        for view in ast.parse(TOOL.read_text()).body
        if isinstance(view, ast.ClassDef)
        for method in view.body
        if isinstance(method, ast.AsyncFunctionDef)
    ]
    assert len(methods) == 14
    for view, method in methods:
        assert method.name in ("get", "put", "post", "delete"), f"{view}.{method.name}"
        assert [d.id for d in method.decorator_list if isinstance(d, ast.Name)] == ["require_admin"], f"{view}.{method.name}"
