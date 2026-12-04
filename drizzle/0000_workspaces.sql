CREATE TABLE roster_workspaces (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 64),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  current_data TEXT NOT NULL CHECK (json_valid(current_data)),
  reset_backup TEXT CHECK (reset_backup IS NULL OR json_valid(reset_backup))
);
