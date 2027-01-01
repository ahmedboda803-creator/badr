PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL,
  icon   TEXT,
  sort   INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS items (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  cat_id INTEGER NOT NULL REFERENCES categories(id),
  name   TEXT NOT NULL,
  desc   TEXT,
  image  TEXT,
  badge  TEXT,
  active INTEGER DEFAULT 1,
  sort   INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS item_options (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL DEFAULT 'الحجم',
  name       TEXT NOT NULL,
  price      REAL NOT NULL,
  sort       INTEGER DEFAULT 0,
  is_default INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT,
  phone      TEXT UNIQUE NOT NULL,
  pass_hash  TEXT NOT NULL,
  role       TEXT DEFAULT 'customer',
  points     INTEGER DEFAULT 0,
  active     INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS addresses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label      TEXT,
  line       TEXT NOT NULL,
  lat        REAL,
  lon        REAL,
  is_default INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  code           TEXT UNIQUE NOT NULL,
  user_id        INTEGER REFERENCES users(id),
  kind           TEXT DEFAULT 'delivery',
  status         TEXT DEFAULT 'new',
  subtotal       REAL NOT NULL DEFAULT 0,
  fee            REAL NOT NULL DEFAULT 0,
  discount       REAL NOT NULL DEFAULT 0,
  points_used    INTEGER DEFAULT 0,
  points_earned  INTEGER DEFAULT 0,
  total          REAL NOT NULL DEFAULT 0,
  pay_method     TEXT DEFAULT 'cash',
  coupon         TEXT,
  address_text   TEXT,
  lat            REAL,
  lon            REAL,
  distance_km    REAL,
  scheduled_for  TEXT,
  notes          TEXT,
  customer_name  TEXT,
  customer_phone TEXT,
  ip             TEXT,
  created_by     INTEGER,
  created_at     TEXT DEFAULT (datetime('now')),
  updated_at     TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id     INTEGER,
  name        TEXT NOT NULL,
  option_name TEXT,
  unit_price  REAL NOT NULL,
  qty         INTEGER NOT NULL DEFAULT 1,
  note        TEXT,
  line_total  REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     TEXT NOT NULL,
  note       TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS coupons (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT UNIQUE NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'percent',
  value      REAL NOT NULL,
  min_order  REAL DEFAULT 0,
  max_uses   INTEGER,
  used       INTEGER DEFAULT 0,
  expires_at TEXT,
  active     INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, item_id)
);

CREATE TABLE IF NOT EXISTS complaints (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER REFERENCES users(id),
  order_id   INTEGER,
  message    TEXT NOT NULL,
  reply      TEXT,
  status     TEXT DEFAULT 'open',
  created_at TEXT DEFAULT (datetime('now')),
  replied_at TEXT
);

CREATE TABLE IF NOT EXISTS offers (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  title    TEXT NOT NULL,
  subtitle TEXT,
  image    TEXT,
  item_id  INTEGER,
  active   INTEGER DEFAULT 1,
  sort     INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_items_cat ON items(cat_id, sort);
CREATE INDEX IF NOT EXISTS idx_opt_item ON item_options(item_id, sort);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oe_order ON order_events(order_id, id);

CREATE TABLE IF NOT EXISTS login_attempts (
  k        TEXT PRIMARY KEY,
  n        INTEGER NOT NULL DEFAULT 0,
  reset_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_user_id  ON orders(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_oi_order       ON order_items(order_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fav_user ON favorites(user_id, item_id);
CREATE INDEX IF NOT EXISTS idx_addr_user      ON addresses(user_id);
CREATE INDEX IF NOT EXISTS idx_compl_user     ON complaints(user_id, id);
CREATE INDEX IF NOT EXISTS idx_sess_user      ON sessions(user_id);

CREATE TABLE IF NOT EXISTS error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  path TEXT, method TEXT, message TEXT, stack TEXT, ip TEXT, ua TEXT
);
CREATE INDEX IF NOT EXISTS idx_err_ts ON error_logs(id DESC);

CREATE TABLE IF NOT EXISTS points_ledger (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id   INTEGER NOT NULL,
  points     INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(order_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_pl_user ON points_ledger(user_id, id DESC);

CREATE TABLE IF NOT EXISTS refunds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount     REAL NOT NULL,
  reason     TEXT,
  by_user    INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ref_order ON refunds(order_id);

CREATE TABLE IF NOT EXISTS shifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  cashier_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opened_at     TEXT DEFAULT (datetime('now')),
  closed_at     TEXT,
  orders_count  INTEGER DEFAULT 0,
  orders_total  REAL DEFAULT 0,
  refunds_total REAL DEFAULT 0,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_shift_cashier ON shifts(cashier_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_ip ON orders(ip, created_at);
