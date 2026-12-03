"""Vercel entrypoint: the FastAPI app as one Python function, serving every /api/* route.

vercel.json rewrites /api/(.*) here; FastAPI still sees the original path. The function only
needs the packages in the root requirements.txt (NumPy, pandas, FastAPI): no PyTorch.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.main import app  # noqa: E402,F401
