"""Copy a consistent diagnosis SQLite snapshot into PostgreSQL and verify every row."""
import argparse
from contextlib import closing
from pathlib import Path
import sqlite3

from psycopg import connect, sql

TABLES = {
    "activity": ("seq", "staff", "actor", "event_id", "action", "subject", "quantity", "at"),
    "paper": (
        "id", "staff", "student", "student_name", "title", "subject", "grade",
        "created_at", "updated_at", "pages", "status", "verdicts", "note",
        "score", "total", "share_token", "report",
    ),
}


def migrate(source_path, target_dsn):
    counts = {}
    uri = Path(source_path).resolve(strict=True).as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as source, connect(target_dsn) as target:
        source.execute("BEGIN")
        for table, columns in TABLES.items():
            source_columns = {row[1] for row in source.execute(f"PRAGMA table_info({table})")}
            selected = [column if column in source_columns else f"NULL AS {column}" for column in columns]
            rows = source.execute(f"SELECT {', '.join(selected)} FROM {table} ORDER BY {columns[0]}").fetchall()
            relation = sql.Identifier("diagnostics", table)
            projection = sql.SQL(", ").join(map(sql.Identifier, columns))
            primary = sql.Identifier(columns[0])
            with target.cursor() as cursor:
                cursor.execute(sql.SQL("LOCK TABLE {} IN SHARE ROW EXCLUSIVE MODE").format(relation))
                cursor.executemany(
                    sql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT DO NOTHING").format(
                        relation, projection, sql.SQL(", ").join(sql.Placeholder() for _ in columns),
                    ),
                    rows,
                )
                cursor.execute(
                    sql.SQL("SELECT {} FROM {} ORDER BY {}").format(projection, relation, primary)
                )
                restored = {row[0]: row for row in cursor.fetchall()}
            if any(restored.get(row[0]) != row for row in rows):
                raise RuntimeError(f"{table}: source and restored rows differ")
            counts[table] = len(rows)
        target.execute("""
            SELECT setval('diagnostics.activity_seq_seq',
                          GREATEST(coalesce(max(seq), 0),
                                   (SELECT last_value FROM diagnostics.activity_seq_seq)),
                          count(*) > 0 OR
                              (SELECT is_called FROM diagnostics.activity_seq_seq))
            FROM diagnostics.activity
        """)
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlite_path")
    parser.add_argument("postgres_dsn")
    args = parser.parse_args()
    print(migrate(args.sqlite_path, args.postgres_dsn))
