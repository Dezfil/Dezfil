/**
 * How often the place of a map, a workflow or a dataset in a project has
 * changed. Undoing a removal has to know that nobody moved the thing since,
 * and neither the project it stands in now nor the document's edit revision
 * says so: a move there and back leaves the first as it was, and an edit
 * changes the second.
 *
 * The store counts by itself, so every road that files, moves or unfiles is
 * in it, a deleted project's included. A map or a workflow has one place and
 * carries its count; a dataset has one in each project, counted beside the
 * filing so that the count outlives it.
 *
 * A workflow in no project remembers the one it was taken out of last: back
 * there it finds its removed steps again, which the people of any other
 * project are not to have.
 */
export const FILING_CHANGES_MIGRATION = `
  ALTER TABLE maps ADD COLUMN filing_changes INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE recipes ADD COLUMN filing_changes INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE recipes ADD COLUMN left_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
  CREATE TRIGGER maps_filing_changed AFTER UPDATE OF project_id ON maps
    WHEN OLD.project_id IS NOT NEW.project_id
    BEGIN UPDATE maps SET filing_changes = filing_changes + 1 WHERE id = NEW.id; END;
  CREATE TRIGGER recipes_filing_changed AFTER UPDATE OF project_id ON recipes
    WHEN OLD.project_id IS NOT NEW.project_id
    BEGIN UPDATE recipes SET filing_changes = filing_changes + 1 WHERE id = NEW.id; END;

  CREATE TABLE dataset_filing_changes (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    table_id TEXT NOT NULL REFERENCES data_tables(id) ON DELETE CASCADE,
    changes INTEGER NOT NULL,
    PRIMARY KEY (project_id, table_id)
  );
  CREATE INDEX idx_dataset_filing_changes_table ON dataset_filing_changes(table_id);
  CREATE TRIGGER dataset_filed AFTER INSERT ON project_datasets
    BEGIN
      INSERT INTO dataset_filing_changes (project_id, table_id, changes) VALUES (NEW.project_id, NEW.table_id, 1)
        ON CONFLICT (project_id, table_id) DO UPDATE SET changes = changes + 1;
    END;
  CREATE TRIGGER dataset_unfiled AFTER DELETE ON project_datasets
    WHEN EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id)
      AND EXISTS (SELECT 1 FROM data_tables WHERE id = OLD.table_id)
    BEGIN
      INSERT INTO dataset_filing_changes (project_id, table_id, changes) VALUES (OLD.project_id, OLD.table_id, 1)
        ON CONFLICT (project_id, table_id) DO UPDATE SET changes = changes + 1;
    END;
`;
