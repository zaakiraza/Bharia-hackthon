-- Midnight is written 00:00; 24:00 is not a valid time (handbook 10). Older data used 24:00.
UPDATE shifts SET end_time = '00:00' WHERE end_time = '24:00';
UPDATE shifts SET start_time = '00:00' WHERE start_time = '24:00';
