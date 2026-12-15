-- Mutable presentation metadata is independent of the frozen import source.
CREATE TABLE ink_vnext_board_metadata (
    board_id uuid PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    value jsonb NOT NULL CHECK(jsonb_typeof(value)='object')
);
