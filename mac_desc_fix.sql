UPDATE items SET desc='' WHERE id BETWEEN 53 AND 57;
UPDATE settings SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key='menu_version';
