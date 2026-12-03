CREATE TABLE zones (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  depot_name TEXT NOT NULL,
  depot_address TEXT NOT NULL,
  depot_lat REAL NOT NULL,
  depot_lng REAL NOT NULL,
  postcode_from INTEGER NOT NULL,
  postcode_to INTEGER NOT NULL,
  avg_speed_kmh REAL NOT NULL DEFAULT 20
);

INSERT INTO zones VALUES
 ('north','North','North Depot','12 Mall Road',31.5820,74.3290,54000,54199,18),
 ('south','South','South Depot','4 Harbour Street',31.4700,74.3100,54200,54399,22),
 ('east','East','East Depot','88 Canal Bank',31.5200,74.4000,54400,54599,20),
 ('west','West','West Depot','31 Railway Road',31.5300,74.2400,54600,54799,20),
 ('central','Central','Central Depot','1 Clock Tower Square',31.5500,74.3400,54800,54999,15);

CREATE TABLE addresses (
  id TEXT PRIMARY KEY,
  merchant_id TEXT REFERENCES merchants(id),
  label TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  line1 TEXT NOT NULL,
  line2 TEXT,
  postcode TEXT NOT NULL,
  lat REAL,
  lng REAL
);

CREATE TABLE holidays (date TEXT PRIMARY KEY, name TEXT NOT NULL);
