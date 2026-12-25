-- Optional uploader notes shown in the Media Vault preview and Review Queue.
ALTER TABLE media_library
  ADD COLUMN IF NOT EXISTS description TEXT DEFAULT NULL;
