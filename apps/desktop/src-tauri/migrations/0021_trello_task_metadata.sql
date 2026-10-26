ALTER TABLE external_tasks ADD COLUMN list_name TEXT;
ALTER TABLE external_tasks ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE external_tasks ADD COLUMN checklists_json TEXT NOT NULL DEFAULT '[]';
