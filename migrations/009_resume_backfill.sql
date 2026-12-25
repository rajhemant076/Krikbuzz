-- Retry failed claims with the newly available legacy AI template source.
UPDATE commentary SET due=clock_timestamp() WHERE line IS NULL AND attempts>0;
