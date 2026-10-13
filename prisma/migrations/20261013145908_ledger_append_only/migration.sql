-- Append-only trigger for audit_ledger_entries
CREATE OR REPLACE FUNCTION forbid_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_ledger_entries is append-only: UPDATE and DELETE are prohibited';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_forbid_ledger_update
BEFORE UPDATE OR DELETE ON audit_ledger_entries
FOR EACH ROW
EXECUTE FUNCTION forbid_ledger_mutation();