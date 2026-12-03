"""Command line tools.

    python -m app.cli refresh [--full] [--no-openf1]   download / update the data snapshot
    python -m app.cli train [--seasons 2014-2026]       walk-forward backtest + final models
    python -m app.cli train --live-only                 retrain only the live models (after new races)
    python -m app.cli info                              what the snapshot and models contain
"""

from __future__ import annotations

import argparse
import logging
import sys
import time


def cmd_refresh(args) -> None:
    from .store import DataStore

    store = DataStore()
    store.load()
    t0 = time.time()
    report = store.refresh(full=args.full, openf1_enabled=not args.no_openf1, progress=print)
    store.save()
    print(f"done in {time.time() - t0:.0f}s: {report}")
    print(f"races={len(store.races)} results={len(store.results)} qualifying={len(store.qualifying)} "
          f"sprints={len(store.sprints)} fp_pace={len(store.fp_pace)} openf1_drivers={len(store.openf1_drivers)}")


def cmd_train(args) -> None:
    from .ml.train import train_everything, train_live_only

    if args.live_only:
        train_live_only(final_seeds=args.final_seeds, epochs=args.epochs, only=args.only)
        return
    first, _, last = args.seasons.partition("-")
    train_everything(first_eval=int(first), last_eval=int(last or first), seeds=args.seeds,
                     final_seeds=args.final_seeds, epochs=args.epochs, only=args.only)


def cmd_info(args) -> None:
    from . import config
    from .store import DataStore

    store = DataStore()
    if not store.load():
        print("No snapshot yet. Run: python -m app.cli refresh")
        return
    print("meta:", store.meta)
    print(store.results.groupby("season").size().to_string())
    print("models dir:", config.MODELS_DIR, sorted(p.name for p in config.MODELS_DIR.glob("*"))[:20])


def main(argv=None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(prog="app.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("refresh")
    p.add_argument("--full", action="store_true", help="re-read every season, not just the current one")
    p.add_argument("--no-openf1", action="store_true", help="skip OpenF1 practice data")
    p.set_defaults(func=cmd_refresh)

    p = sub.add_parser("train")
    p.add_argument("--seasons", default="2014-2026", help="walk-forward test seasons, e.g. 2014-2026")
    p.add_argument("--seeds", type=int, default=3, help="ensemble size for walk-forward models")
    p.add_argument("--final-seeds", type=int, default=5, help="ensemble size for the live models")
    p.add_argument("--epochs", type=int, default=160)
    p.add_argument("--only", default="", help="comma list of tasks: quali,race,race_pre")
    p.add_argument("--live-only", action="store_true",
                   help="only retrain the live models on all data (about a minute); keeps the backtest")
    p.set_defaults(func=cmd_train)

    p = sub.add_parser("info")
    p.set_defaults(func=cmd_info)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    sys.exit(main())
