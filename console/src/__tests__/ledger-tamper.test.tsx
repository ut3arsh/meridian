import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LedgerAuditView } from '../views/LedgerAuditView.js';
import { api, StoredLedgerEntry } from '../lib/api-client.js';
import { GENESIS_HASH, computeEntryHash, canonicalize, computePayloadHash } from '../lib/ledger-verifier.js';

vi.mock('../lib/api-client.js', () => ({
  api: {
    getLedgerEntries: vi.fn(),
    verifyLedger: vi.fn(),
  },
}));

describe('LedgerAuditView - Guided 3-Step Tamper Lab Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function mockLedgerData(): Promise<StoredLedgerEntry[]> {
    const p1 = { test: 'seed-1' };
    const c1 = canonicalize(p1);
    const h1 = await computePayloadHash(c1);
    const hash1 = await computeEntryHash({
      sequenceNum: 1,
      previousHash: GENESIS_HASH,
      caseId: '00000000-0000-0000-0000-000000000001',
      actionType: 'CASE_CREATED',
      amount: '50.00',
      currency: 'USD',
      status: 'PENDING',
      recordedAtIso: '2026-01-01T00:00:00.000Z',
      payloadHash: h1,
    });

    const entry1: StoredLedgerEntry = {
      sequenceNum: 1,
      caseId: '00000000-0000-0000-0000-000000000001',
      actionType: 'CASE_CREATED',
      amount: '50.00',
      currency: 'USD',
      status: 'PENDING',
      payloadCanonical: c1,
      payloadJson: p1,
      payloadHash: h1,
      previousHash: GENESIS_HASH,
      currentHash: hash1,
      recordedAt: '2026-01-01T00:00:00.000Z',
    };

    return [entry1];
  }

  it('runs complete 3-step interactive tamper walkthrough', async () => {
    const initialEntries = await mockLedgerData();
    vi.mocked(api.getLedgerEntries).mockResolvedValue({
      entries: initialEntries,
      hasMore: false,
    });

    render(<LedgerAuditView />);

    // Switch to Tamper Lab tab
    const tamperTabBtn = screen.getByRole('button', { name: /Tamper Lab/i });
    fireEvent.click(tamperTabBtn);

    // Verify 3 numbered steps exist
    await waitFor(() => {
      expect(screen.getByText(/Step 1: Verify pristine chain \(passes\)/i)).not.toBeNull();
      expect(screen.getByText(/Step 2: Edit one amount inline below/i)).not.toBeNull();
      expect(screen.getByText(/Step 3: Verify again \(fails\)/i)).not.toBeNull();
    });

    // Step 1: Click "Verify ledger chain"
    const step1Btn = screen.getByRole('button', { name: /Verify ledger chain/i });
    fireEvent.click(step1Btn);

    await waitFor(() => {
      expect(screen.getByText(/Chain Verified \(Passes\)/i)).not.toBeNull();
      expect(screen.getByText(/Checked 1 entries/i)).not.toBeNull();
    });

    // Step 2: Tamper amount on sequence 1 via quick tamper button
    const quickTamperBtn = screen.getByRole('button', { name: /Quick Tamper Seq #1/i });
    fireEvent.click(quickTamperBtn);

    await waitFor(() => {
      expect(screen.getByText(/Sequence #1 amount tampered in local memory/i)).not.toBeNull();
    });

    // Step 3: Click "Verify again"
    const step3Btn = screen.getByRole('button', { name: /Verify again/i });
    fireEvent.click(step3Btn);

    await waitFor(() => {
      expect(screen.getByText(/Verification Failed!/i)).not.toBeNull();
      expect(screen.getAllByText(/ENTRY_HASH_MISMATCH/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/Broken Sequence:/i)).not.toBeNull();
      expect(screen.getByText(/EXPECTED HASH \(Recorded in Chain\)/i)).not.toBeNull();
      expect(screen.getByText(/COMPUTED HASH \(Recalculated from Modified Row\)/i)).not.toBeNull();
    });

    // Action: Reset to pristine
    const resetBtn = screen.getByRole('button', { name: /Action: Reset to pristine/i });
    fireEvent.click(resetBtn);

    await waitFor(() => {
      expect(screen.queryByText(/Verification Failed!/i)).toBeNull();
      expect(screen.getAllByText(/Pristine/i).length).toBeGreaterThan(0);
    });
  });
});
