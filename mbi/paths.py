"""Filesystem layout (spec section 5.2). Everything is resolved lazily so tests can
point MBI_DATA_DIR at a temporary directory."""
from __future__ import annotations

import os
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    return Path(os.environ.get("MBI_DATA_DIR", ROOT / "data"))


def prices_daily_dir() -> Path:
    return data_dir() / "prices" / "daily"


def prices_daily_file(d: date) -> Path:
    return prices_daily_dir() / f"{d.year:04d}" / f"{d.isoformat()}.parquet"


def prices_all_file() -> Path:
    return data_dir() / "prices" / "prices_all.parquet"


def indices_dir() -> Path:
    return data_dir() / "indices"


def indices_daily_file(d: date) -> Path:
    return indices_dir() / "daily" / f"{d.year:04d}" / f"{d.isoformat()}.parquet"


def indices_latest_json() -> Path:
    return indices_dir() / "indices_latest.json"


def indices_history_json() -> Path:
    return indices_dir() / "indices_history.json"


def index_config() -> Path:
    return config_dir() / "index_config.json"


def delivery_dir() -> Path:
    return data_dir() / "delivery"


def delivery_daily_file(d: date) -> Path:
    return delivery_dir() / "daily" / f"{d.year:04d}" / f"{d.isoformat()}.parquet"


def delivery_summary_json() -> Path:
    return delivery_dir() / "delivery_summary.json"


def mtf_dir() -> Path:
    return data_dir() / "mtf"


def mtf_daily_file(d: date) -> Path:
    return mtf_dir() / "daily" / f"{d.year:04d}" / f"{d.isoformat()}.parquet"


def mtf_revised_file(d: date) -> Path:
    return mtf_dir() / "revised" / f"{d.isoformat()}.parquet"


def mtf_summary_json() -> Path:
    return mtf_dir() / "mtf_summary.json"


def securities_dir() -> Path:
    return data_dir() / "securities"


def securities_file() -> Path:
    return securities_dir() / "securities.parquet"


def surveillance_daily_file(d: date) -> Path:
    return securities_dir() / "surveillance" / f"{d.year:04d}" / f"{d.isoformat()}.parquet"


def fno_dir() -> Path:
    return data_dir() / "fno"


def fno_daily_file(kind: str, d: date) -> Path:
    """kind: bhav (raw F&O bhavcopy), participant (FII/DII/Pro/Client OI + volume), mwpl (MWPL usage + ban list)."""
    return fno_dir() / kind / f"{d.year:04d}" / f"{d.isoformat()}.parquet"


def fno_table_file() -> Path:
    return fno_dir() / "fno_daily.parquet"


def breadth_dir() -> Path:
    return data_dir() / "breadth"


def history_csv() -> Path:
    return breadth_dir() / "breadth_history.csv"


def history_parquet() -> Path:
    return breadth_dir() / "breadth_history.parquet"


def latest_json() -> Path:
    return breadth_dir() / "breadth_latest.json"


def ma_breadth_json() -> Path:
    return breadth_dir() / "ma_breadth.json"


def day_detail_file(d: date) -> Path:
    return breadth_dir() / "days" / f"{d.year:04d}" / f"{d.isoformat()}.csv"


def meta_dir() -> Path:
    return data_dir() / "meta"


def universe_history_dir() -> Path:
    return meta_dir() / "universe_history"


def status_file() -> Path:
    return meta_dir() / "data_status.json"


def holidays_cache() -> Path:
    return meta_dir() / "holidays_cache.json"


def no_session_file() -> Path:
    return meta_dir() / "no_session_dates.json"


def shares_cache() -> Path:
    return meta_dir() / "shares_outstanding.csv"


def split_validation_file() -> Path:
    return meta_dir() / "split_validation.json"


def logs_dir() -> Path:
    return meta_dir() / "logs"


def config_dir() -> Path:
    return data_dir() / "config"


def splits_config() -> Path:
    return config_dir() / "split_adjustments.json"


def regime_config() -> Path:
    return config_dir() / "regime_config.json"


def calendar_config() -> Path:
    return config_dir() / "calendar.json"


def app_config() -> Path:
    return config_dir() / "app_config.json"


def seed_universe_file() -> Path:
    return ROOT / "universe_seed_750.csv"


def seed_splits_file() -> Path:
    return ROOT / "splits_seed.csv"


def themes_dir() -> Path:
    return data_dir() / "themes"


def screener_dir() -> Path:
    return data_dir() / "screener"


def theme_config() -> Path:
    return config_dir() / "theme_config.json"


def theme_sectors_file() -> Path:
    """The sector layer (sector -> group names). ``data/config/theme_sectors.json`` overrides the copy shipped at the repo root."""
    custom = config_dir() / "theme_sectors.json"
    return custom if custom.exists() else ROOT / "Indian_Theme_Sectors.json"


def themes_file() -> Path:
    """The group list. ``data/config/themes.txt`` overrides the copy shipped at the repo root."""
    custom = config_dir() / "themes.txt"
    return custom if custom.exists() else ROOT / "Indian_Micro_Sector_Themes.txt"
