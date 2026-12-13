"""Storage on the existing PostgreSQL cluster, with SQLite kept for local use."""
import os
import sqlite3

DSN = os.environ.get("DIAG_PG_DSN")
SQLITE_PATH = os.environ.get("DIAG_DB", "/var/lib/siyue-diagnostics/activity.sqlite3")


class Postgres:
    def __init__(self):
        from psycopg import connect
        from psycopg.rows import dict_row

        self.connection = connect(
            DSN,
            row_factory=dict_row,
            connect_timeout=3,
            application_name="siyue-diagnostics",
            options="-c search_path=diagnostics,pg_catalog -c statement_timeout=5000",
        )

    def execute(self, query, params=None):
        # The diagnosis queries use positional binds. User input is always a parameter.
        if params is not None:
            return self.connection.execute(query.replace("?", "%s"), params)
        return self.connection.execute(query)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return self.connection.__exit__(exc_type, exc, traceback)

    def close(self):
        self.connection.close()


def database():
    if DSN:
        return Postgres()
    conn = sqlite3.connect(SQLITE_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    return conn
