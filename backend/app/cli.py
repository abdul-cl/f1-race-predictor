"""Command line tools.

    python -m app.cli refresh [--full] [--no-openf1]   download / update the data snapshot
    python -m app.cli train [--seasons 2014-2026]       walk-forward backtest + live models
    python -m app.cli train --live-only [--if-new-results]  retrain only the live models
    python -m app.cli predict-next                      save the next race's pre-qualifying and pre-race predictions
    python -m app.cli export                            write .npz (NumPy) copies of every .pt model
    python -m app.cli upgrades                          FIA upgrade declarations -> data/snapshot/upgrades.csv
    python -m app.cli info                              what the snapshot and models contain

Training needs PyTorch; refresh, predict-next and the API only need NumPy.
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
        trained = train_live_only(final_seeds=args.final_seeds, epochs=args.epochs, only=args.only,
                                  if_new=args.if_new_results)
        print("live models retrained" if trained else "live models already up to date")
        return
    first, _, last = args.seasons.partition("-")
    train_everything(first_eval=int(first), last_eval=int(last or first), seeds=args.seeds,
                     final_seeds=args.final_seeds, epochs=args.epochs, only=args.only)


def cmd_predict_next(args) -> None:
    """Run the next race's predictions so the calls made before qualifying and before the race
    are saved (models/live_quali_predictions.json, models/live_predictions.json)."""
    from .predictor import Predictor
    from .store import DataStore

    store = DataStore()
    store.load()
    pred = Predictor(store)
    nxt = store.next_race()
    if not nxt or not pred.ready:
        print("no upcoming race (or no trained models): nothing to save")
        return
    season, rnd = int(nxt["season"]), int(nxt["round"])
    q = pred.predict_quali(season, rnd)
    pole = max(q["drivers"], key=lambda d: d["p_pole"])
    out = pred.predict_race(season, rnd, explain=False)
    fav = out["drivers"][0]
    print(f"{season} round {rnd} {nxt['race_name']}: qualifying ({q['mode']}) favourite {pole['name']} "
          f"{pole['p_pole']:.1%}; race ({out['mode']}) favourite {fav['name']} {fav['p_win']:.1%}")


def cmd_export(args) -> None:
    from . import config
    from .ml.ensemble import Ensemble

    paths = sorted(config.MODELS_DIR.glob("*.pt")) + sorted((config.MODELS_DIR / "walkforward").glob("*.pt"))
    for p in paths:
        Ensemble.load(p).export_npz(p.with_suffix(".npz"))
    print(f"exported {len(paths)} models to .npz")


def cmd_upgrades(args) -> None:
    """Download any missing FIA car presentation documents (slowly) and rebuild upgrades.csv."""
    import pandas as pd

    from . import config
    from .sources import fia
    from .store import DataStore, utcnow

    store = DataStore()
    store.load()
    races = store.races[pd.to_datetime(store.races["date"]) <= pd.Timestamp(utcnow().date())]
    try:
        rows = fia.upgrade_rows(races, refetch_missing=args.retry_missing, progress=print, cached_only=args.cached_only)
    except fia.RateLimited:
        raise SystemExit("fia.com asked us to slow down; try again in a few minutes")
    df = pd.DataFrame(rows).sort_values(["season", "round", "lineage"])
    df.to_csv(config.SNAPSHOT_DIR / "upgrades.csv", index=False)
    print(f"wrote {len(df)} rows for {df.groupby(['season', 'round']).ngroups} events to upgrades.csv")


def cmd_tracks(args) -> None:
    from .tracks import OUT, build_tracks

    tracks = build_tracks()
    print(f"wrote {len(tracks)} circuit outlines to {OUT}")


def cmd_story(args) -> None:
    from .predictor import Predictor
    from .store import DataStore
    from . import story

    store = DataStore()
    store.load()
    pred = Predictor(store)
    if args.seasons:
        a, _, b = args.seasons.partition("-")
        seasons = list(range(int(a), int(b or a) + 1))
    else:
        seasons = [store.current_season()]
    wrote = story.save(pred, seasons, if_stale=args.if_stale)
    print(f"replayed {wrote or 'nothing new'} into {story.STORIES}")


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
    logging.getLogger("httpx").setLevel(logging.WARNING)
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
    p.add_argument("--if-new-results", action="store_true",
                   help="with --live-only: skip when the live models already include the latest race")
    p.set_defaults(func=cmd_train)

    p = sub.add_parser("predict-next")
    p.set_defaults(func=cmd_predict_next)

    p = sub.add_parser("export")
    p.set_defaults(func=cmd_export)

    p = sub.add_parser("upgrades")
    p.add_argument("--retry-missing", action="store_true", help="look again for events with no document")
    p.add_argument("--cached-only", action="store_true", help="only use documents already downloaded")
    p.set_defaults(func=cmd_upgrades)

    p = sub.add_parser("tracks")
    p.set_defaults(func=cmd_tracks)

    p = sub.add_parser("story", help="replay a season round by round for the season review page")
    p.add_argument("--seasons", default="", help="e.g. 2026 or 2014-2026 (default: the current season)")
    p.add_argument("--if-stale", action="store_true", help="skip seasons whose saved replay already has the latest race")
    p.set_defaults(func=cmd_story)

    p = sub.add_parser("info")
    p.set_defaults(func=cmd_info)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    sys.exit(main())
