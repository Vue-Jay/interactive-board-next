-- Old motion-only imports and explicit pilot allowlists keep their old contract.
ALTER TABLE board_migration_admissions
    ADD COLUMN editable_objects boolean NOT NULL DEFAULT false;
