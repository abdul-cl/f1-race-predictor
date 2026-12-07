# Gridcast: F1 race predictions

Gridcast predicts Formula 1 qualifying and races with a PyTorch ranking network trained on every Grand Prix weekend since 2010. It pulls live data from the [Jolpica F1 API](https://github.com/jolpica/jolpica-f1) and [OpenF1](https://openf1.org), so predictions update after every session.

![Home page: the next race with each driver's chance to win, shown on the expected starting grid](docs/screenshots/home.png)

## What it does

| Page | What you get |
|---|---|
| **Home** | The next race on a painted starting grid with every driver's chance to win, last race's call against the result, and the season race by race. |
| **Race** | Win, podium, points and retirement odds for every driver, the full finishing-position distribution, and per-driver explanations. Before qualifying, a model built for that moment gives the odds (form, lap-time pace, any practice, and a sprint if it ran first), and the qualifying model shows each driver's likely grid slot. Past races show the pre-race odds next to what happened. |
| **Qualifying** | Pole, top-three and Q3 odds, sharpened by this weekend's practice pace once there is any. |
| **Grid Lab** | Drag the cars into any starting order (or send one to the pit lane), pick a circuit and race conditions, and the race re-simulates 20,000 times as you drag. |
| **Championship** | Standings, points progression and live title odds. Once the title is mathematically decided (as 2026 is: Antonelli clinched it in Mexico City with four races to spare), predictions close and it points you to the simulator. |
| **Season simulator** | Rewind any season since 2014 to any round and replay the rest thousands of times. Try other points systems, team pace adjustments and more chaotic races. For past seasons it uses a model that never saw that season. |
| **Drivers** | Season stats, form at every round, teammate head-to-heads, and the model's current ranking. |
| **How it works** | The architecture, the walk-forward backtest against baselines, a calibration chart and feature importance. |

| Grid Lab | Title predictions closed for 2026 |
|---|---|
| ![Grid Lab: draggable starting grid and live predicted result](docs/screenshots/grid-lab.png) | ![Championship page: Antonelli has already won, try the simulator](docs/screenshots/championship-closed.png) |

| A finished race: odds before, result after | Simulator: 2021 from round 11 |
|---|---|
| ![Race page for the Qatar GP with predictions and results](docs/screenshots/race-prediction.png) | ![Simulator replaying 2021 from the Hungarian GP](docs/screenshots/simulator.png) |

## The model

**Inputs.** Each driver in a session gets about 45 features, all computed only from sessions that finished earlier:

- recent race and qualifying form (exponentially weighted), points, wins and podiums
- retirement rate, positions gained, and the gap to their teammate
- the car's recent results and reliability, followed through rebrands (Toro Rosso to AlphaTauri to RB, Sauber to Audi)
- lap-time pace (qualifying and pre-qualifying predictions): how far each car and driver has been off the fastest over one lap (best qualifying lap) and over a race (finishing gap, with lapped cars extrapolated, and fastest lap), plus whether the car is getting quicker. Gaps are measured in the field's median gap, so a wet session where everyone is seconds apart and a dry one compare fairly. Positions say who was ahead; these say by how much. They restart from zero at each rules reset, because new rules mean new cars
- the driver's and team's record at this circuit, and how much the grid decides races there
- practice pace (best lap and long-run pace, 2023 onwards), sprint results, and for races the grid and qualifying gap
- season context: round, regulation resets in 2014, 2017, 2022 and 2026, and championship position

The race model, which already knows this weekend's grid and qualifying gap, leaves out the older lap-time pace: in the backtest it made those odds worse (overconfident), while it made qualifying and pre-qualifying odds better.

**Car upgrades.** Every input above is re-measured after each session. Qualifying predictions also get inputs built to catch upgrades as they show up on track: each car's pace at its latest race on its own (an average dilutes a sudden step), how far that is from its recent average, how much quicker or slower than usual each driver is in this weekend's practice, and practice read the way each team's practice usually reads (some teams always look slower on Friday than they are on Saturday). In the backtest these took qualifying log-loss from 1.531 to 1.493. Neither race model got better with them, so only qualifying uses them. The FIA's own list of each team's declared upgrades (2024 onwards) was tested too: `python -m app.cli upgrades` turns those documents into `backend/data/snapshot/upgrades.csv`, but they didn't reliably improve the odds in a 2025-26 test, so the models leave them out. Tyre wear measured on practice long runs (2023 onwards) was tried for the race models as well and made their odds worse in every test run: Friday long runs mix different fuel loads and engine modes.

**Network** (`backend/app/ml/model.py`). This is a wide-and-deep set transformer. A linear "wide" path carries the main effects. A deep path (an MLP encoder plus self-attention across the field, with no positional encoding, so drivers are a set rather than a sequence) learns the interactions, starting from zero. It has three heads:

- **Win chance.** A per-driver logistic output with P(win) = σ(uᵢ) / Σⱼ σ(uⱼ). Its ceiling stops the model calling anyone a 99% certainty after a dominant season; a plain softmax was badly overconfident going into 2024.
- **Finishing order.** A Plackett-Luce likelihood over everyone behind the winner.
- **Retirement risk.** One probability per car.

The live model is an ensemble of 5 networks (about 13k parameters each), with temperatures calibrated on held-out weekends.

**Serving without PyTorch** (`backend/app/ml/infer.py`). PyTorch is only used for training. Every model is also saved as a `.npz` file, and the API runs the identical forward pass in NumPy (tests check the outputs match PyTorch to within 0.0002). That keeps the live API small enough for free serverless hosting.

**From scores to odds** (`backend/app/ml/sampling.py`). 20,000 races are drawn with the Gumbel-max trick, which turns the three outputs into win, podium, points, every finishing position and expected points. The season simulator does the same for every remaining race, adding a random walk in team and driver pace so that distant races are less certain.

**Explanations.** For each driver, each group of inputs ("Starting grid", "Car performance", "Driver form" and so on) is swapped for the field average, and the change in the driver's rating is that factor's contribution.

The season simulator's pace drift (0.25 per race) was calibrated by replaying every season from 2014 to 2025 from rounds 1, 25%, 50% and 75% in, and picking the value that gave the real champions the highest probability.

### How well it works

Walk-forward backtest: every season from 2014 to 2026 is predicted by models trained only on earlier seasons, giving 274 races and 274 qualifying sessions they had never seen.

| Race, from the grid | Favourite wins | Podium places called | Log-loss on the winner (lower is better) | Brier |
|---|---|---|---|---|
| **Gridcast** | **57.7%** | 67.4% | **1.221** | **0.581** |
| Win-or-not classifier (version 1's approach) | 56.6% | 68.0% | 1.259 | 0.594 |
| Same ranking model, linear only | 55.5% | 67.2% | 1.350 | 0.595 |
| Grid order (pole sitter wins) | 55.1% | **69.3%** | 1.483 | 0.637 |

| Qualifying, and the race before qualifying | Favourite right | Top-three / podium places called | Log-loss on the winner (lower is better) | Brier |
|---|---|---|---|---|
| **Gridcast**, pole | **40.1%** | **68.1%** | **1.493** | **0.702** |
| Win-or-not classifier, pole | 39.8% | 67.9% | 1.504 | 0.715 |
| **Gridcast**, race before qualifying | **43.8%** | **61.4%** | **1.502** | **0.682** |
| Win-or-not classifier, race before qualifying | 40.9% | **61.4%** | 1.522 | 0.696 |

Lap-time pace and the upgrade inputs (December 2026) took qualifying log-loss from 1.543 to 1.493 and the race before qualifying from 1.523 to 1.502. The simple classifier gets the same inputs, and the network is now ahead of it on both (it used to tie). Unlike that classifier, the network also predicts the full order and retirements. The calibration chart on the How it works page shows that when it says 30%, it happens about 30% of the time.

Before qualifying, the race page now uses the pre-qualifying race model directly. In the backtest it beat the old approach (simulate qualifying, then race from each sampled grid) in 7 of the 9 seasons from 2014 to 2022, so the "race before qualifying" row grades exactly what the page shows.

In 2026 its pre-race favourite won 15 of 23 races, from a model that hadn't seen a single 2026 result. From now on, the live model's last predictions before each race and each qualifying session are saved (`backend/models/live_predictions.json` and `backend/models/live_quali_predictions.json`), so every new weekend gets an honest before-and-after.

## Running it

You need Python 3.12+ (developed on 3.15 with PyTorch 2.15) and Node 20+.

```bash
# API: http://localhost:8000 (docs at /docs)
cd backend
python -m venv .venv
.venv/Scripts/activate          # Windows; use `source .venv/bin/activate` on macOS/Linux
pip install -r requirements-dev.txt   # training + tests (adds PyTorch); the API alone needs only requirements.txt
uvicorn app.main:app --port 8000
```

```bash
# Website: http://localhost:5173 (proxies /api to port 8000)
cd frontend
npm install
npm run dev
```

The repo ships with a data snapshot (`backend/data/snapshot/`) and trained models (`backend/models/`), so both run immediately and offline.

### Keeping it fresh

```bash
cd backend
python -m app.cli refresh              # new results + practice laps (a local API also does this by itself after each session)
python -m app.cli train --live-only    # retrain the live models on the latest results (~1 min)
python -m app.cli predict-next         # save the next race's pre-race prediction
python -m app.cli train                # full walk-forward backtest 2014-2026 + live models (~10 min on a laptop CPU)
python -m pytest                       # 41 tests, no network needed
```

On the deployed site, the GitHub Action below runs the first three for you.

Optional settings (environment variables): `GRIDCAST_REFRESH_MIN` (background refresh interval, default 60, `0` = off), `GRIDCAST_OPENF1=0` (skip practice data), `GRIDCAST_ALLOWED_ORIGINS` (CORS if the site and API are on different domains), `GRIDCAST_ADMIN_KEY` (protects `POST /api/admin/refresh`), and `VITE_API_URL` (the API location for a frontend built separately).

## Deploying for free: Vercel + GitHub Actions

The website and the API deploy together as one Vercel project, and GitHub keeps the data fresh. Nothing has to run on a server of your own, and nothing ever goes to sleep.

- **`vercel.json`** defines two [Vercel services](https://vercel.com/docs/services) under one domain. `web` builds the site from `frontend/` and answers every page. `api` runs the FastAPI app from `backend/` (`app.main:app`) and gets every `/api/...` request. Vercel installs only `backend/requirements.txt` (NumPy, pandas, FastAPI). The old app in `legacy/` isn't listed, so it isn't deployed.
- **`.github/workflows/refresh.yml`** runs on GitHub's servers every 3 hours, and every hour on race weekends. It downloads new results and practice laps, retrains the live models after each race, saves the next race's prediction, and commits whatever changed. Each commit makes Vercel redeploy with the new data.

Setup:

1. **Vercel:** sign in at [vercel.com](https://vercel.com) with GitHub, then choose **Add New > Project** and import this repository. Vercel reads the two services from `vercel.json`, so you don't need to add any settings or environment variables. Click **Deploy**, and the site goes live at `https://<project-name>.vercel.app`.
2. **Let the Action commit:** on GitHub, go to the repository's **Settings > Actions > General > Workflow permissions**, choose **Read and write permissions**, and save.
3. **Test it once:** open the **Actions** tab, select **Refresh data and predictions**, then **Run workflow**. It takes about 3 to 5 minutes and only commits if something changed.
4. **Optional, your own domain:** in Vercel, go to **Project > Settings > Domains**.

Vercel's free Hobby plan is for non-commercial projects. GitHub pauses scheduled workflows after 60 days without repository activity, so the workflow also commits once a week to stay active through the winter break.

## Project layout

```
vercel.json       Vercel services: "web" (frontend/) + "api" (backend/, app.main:app) on one domain
.github/workflows/refresh.yml   scheduled data refresh, retraining and redeploys
backend/
  app/
    sources/      Jolpica + OpenF1 clients: on-disk cache, rate limits, retries
    store.py      tidy tables (races, results, qualifying, sprints, practice pace) + refresh
    features.py   leak-free feature engineering (the History walk)
    ml/           RankNet + losses and training (PyTorch), NumPy inference, Monte Carlo
    predictor.py  race / qualifying / Grid Lab predictions and explanations
    simulate.py   the season simulator
    points.py     points systems by era, standings, "is the title decided?"
    api.py        HTTP endpoints;  main.py: app, CORS, background refresh;  cli.py: commands
  data/snapshot/  committed data snapshot
  models/         trained models (.pt for PyTorch, .npz for serving), metrics, saved predictions
  tests/          pytest suite on a synthetic championship
frontend/         React 19 + TypeScript + Tailwind 4 + TanStack Query + dnd-kit + d3
legacy/           version 1 (CSV data + Random Forest), kept for reference
```

## What changed from version 1

Version 1 trained a Random Forest on CSV files to answer one question: will this driver win? Its data script sorted races alphabetically, so Abu Dhabi counted as the first race of every season and the "points before this race" features contained future results. That made its accuracy look better than it was. Version 2 rebuilds the data pipeline on live APIs, computes every feature strictly in date order (a test checks this), predicts the whole order rather than a yes/no, and is judged only on seasons it never saw.

## Credits

Data from the Jolpica F1 API and OpenF1. Gridcast is an unofficial fan project and is not associated in any way with the Formula 1 companies. F1, FORMULA ONE and related marks are trademarks of Formula One Licensing B.V.
